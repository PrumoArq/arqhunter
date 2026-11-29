// ============================================================
// ARQHunter / skadi — BACK-END: busca real (Google Places API New) com PÁGINAS.
// ------------------------------------------------------------
// A busca de texto do Google trava em ~60 resultados. Pra passar disso a gente
// QUEBRA A CIDADE EM ZONAS (uma grade no mapa) e busca zona por zona — cada
// zona devolve até 60 negócios diferentes. O front junta as páginas sem repetir.
//
// Chave secreta no env GOOGLE_PLACES_API_KEY (nunca no código).
// ============================================================

const PLACES_URL = "https://places.googleapis.com/v1/places:searchText";

// campos dos negócios
const BIZ_MASK = [
  "places.id",
  "places.displayName",
  "places.formattedAddress",
  "places.nationalPhoneNumber",
  "places.internationalPhoneNumber",
  "places.websiteUri",
  "places.rating",
  "places.userRatingCount",
  "places.googleMapsUri",
  "places.primaryTypeDisplayName",
  "nextPageToken"
].join(",");

// pra geolocalizar a cidade (só o retângulo que ela ocupa no mapa)
const GEO_MASK = "places.viewport";

const SITE_FALSO = /(wa\.me|whatsapp\.com|instagram\.com|facebook\.com|fb\.com|fb\.me|linktr\.ee|linktree|bio\.link|beacons\.ai|linkme\.bio|about\.me|t\.me|telegram\.me|linkbio|campsite\.bio|flowpage|solo\.to)/i;
const siteEhReal = (url) => !!url && !SITE_FALSO.test(url);

function soDigitosWhats(tel) {
  if (!tel) return null;
  let d = String(tel).replace(/\D/g, "");
  if (!d) return null;
  if (!d.startsWith("55")) d = "55" + d;
  return d;
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Use POST" });

  const apiKey = process.env.GOOGLE_PLACES_API_KEY;
  if (!apiKey) return res.status(500).json({ error: "GOOGLE_PLACES_API_KEY não configurada no servidor" });

  // uma requisição ao Places, paginando até maxPages páginas internas do Google (20 cada)
  async function searchPlaces(baseBody, maxPages, mask) {
    const out = [];
    let token = null;
    for (let pg = 0; pg < maxPages; pg++) {
      const rb = { ...baseBody, pageSize: 20 };
      if (token) rb.pageToken = token;
      const resp = await fetch(PLACES_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Goog-Api-Key": apiKey, "X-Goog-FieldMask": mask },
        body: JSON.stringify(rb)
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        if (pg === 0) throw { status: resp.status, detail: (data && data.error && data.error.message) || data };
        break;
      }
      if (Array.isArray(data.places)) out.push(...data.places);
      token = data.nextPageToken || null;
      if (!token) break;
    }
    return out;
  }

  // divide o retângulo da cidade (viewport) numa grade de cols x rows zonas
  function buildGrid(vp, cols, rows) {
    const loLat = vp.low.latitude, loLng = vp.low.longitude;
    const hiLat = vp.high.latitude, hiLng = vp.high.longitude;
    const dLat = (hiLat - loLat) / rows, dLng = (hiLng - loLng) / cols;
    const tiles = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        tiles.push({
          low:  { latitude: loLat + r * dLat,       longitude: loLng + c * dLng },
          high: { latitude: loLat + (r + 1) * dLat, longitude: loLng + (c + 1) * dLng }
        });
      }
    }
    return tiles;
  }

  function mapProspects(places, nicho, cidade) {
    return places.map(p => {
      const tel = p.nationalPhoneNumber || p.internationalPhoneNumber || null;
      const rawSite = p.websiteUri || null;
      const real = siteEhReal(rawSite);
      return {
        id: p.id,
        nome: (p.displayName && p.displayName.text) || "(sem nome)",
        categoria: (p.primaryTypeDisplayName && p.primaryTypeDisplayName.text) || nicho,
        cidade: cidade || "",
        endereco: p.formattedAddress || "",
        telefone: tel,
        whatsapp: soDigitosWhats(tel),
        instagram: null,
        site: real ? rawSite : null,
        siteFraco: (!real && rawSite) ? rawSite : null,
        notaGoogle: (typeof p.rating === "number") ? p.rating : null,
        avaliacoes: p.userRatingCount || 0,
        mapsUrl: p.googleMapsUri || null,
        fonte: "maps",
        siteScore: null,
        diagnostico: []
      };
    });
  }

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const nicho  = (body.nicho  || "").trim();
    const cidade = (body.cidade || "").trim();
    const filtro = body.filtro || "todos";
    if (!nicho) return res.status(400).json({ error: "Informe o nicho" });

    let places = [];
    let tiles = [];   // zonas que FALTAM buscar (o front devolve pra pedir a próxima página)

    if (Array.isArray(body.tiles) && body.tiles.length) {
      // PRÓXIMA PÁGINA: busca a próxima zona da grade
      const tile = body.tiles[0];
      tiles = body.tiles.slice(1);
      places = await searchPlaces(
        { textQuery: nicho, languageCode: "pt-BR", regionCode: "BR", locationRestriction: { rectangle: tile } },
        3, BIZ_MASK
      );
    } else if (cidade) {
      // PRIMEIRA PÁGINA com cidade: geolocaliza a cidade e monta a grade (3x3 = 9 zonas)
      let vp = null;
      try {
        const geo = await searchPlaces({ textQuery: cidade, languageCode: "pt-BR", regionCode: "BR" }, 1, GEO_MASK);
        vp = geo[0] && geo[0].viewport;
      } catch (_) { /* se a geo falhar, cai no texto normal abaixo */ }

      if (vp && vp.low && vp.high) {
        const grade = buildGrid(vp, 3, 3);
        tiles = grade.slice(1);
        places = await searchPlaces(
          { textQuery: nicho, languageCode: "pt-BR", regionCode: "BR", locationRestriction: { rectangle: grade[0] } },
          3, BIZ_MASK
        );
      } else {
        // sem viewport: busca de texto simples (até 60)
        places = await searchPlaces({ textQuery: `${nicho} em ${cidade}`, languageCode: "pt-BR", regionCode: "BR" }, 3, BIZ_MASK);
      }
    } else {
      // sem cidade: busca de texto simples
      places = await searchPlaces({ textQuery: nicho, languageCode: "pt-BR", regionCode: "BR" }, 3, BIZ_MASK);
    }

    let prospects = mapProspects(places, nicho, cidade);
    if (filtro === "sem-site" || filtro === "precisa") prospects = prospects.filter(p => !p.site);

    return res.status(200).json({ prospects, total: prospects.length, tiles });
  } catch (err) {
    if (err && err.status) {
      return res.status(err.status).json({ error: "O Google Places recusou a busca", detail: err.detail });
    }
    return res.status(502).json({ error: "Falha ao buscar no Google Places", detail: String(err) });
  }
}
