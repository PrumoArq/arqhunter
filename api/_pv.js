// skadi — contador de aberturas das prévias (/p/<slug>/)
// Um script minúsculo no fim de cada prévia avisa o /api/pv quando alguém abre.
// Não conta: robôs (prévia de link do WhatsApp, Google, PageSpeed) nem você
// quando está logado no skadi no mesmo navegador. Recarregar a página na mesma
// aba também não conta de novo.
export const PV_SNIPPET = `<script data-skadi-pv>(function(){try{var s=(location.pathname.match(/\\/p\\/([a-z0-9-]+)/)||[])[1];if(!s||/bot|crawl|spider|lighthouse|headless|pagespeed/i.test(navigator.userAgent))return;for(var i=0;i<localStorage.length;i++){if(/^sb-.*-auth-token$/.test(localStorage.key(i)||""))return}var k="skpv_"+s;if(sessionStorage.getItem(k))return;sessionStorage.setItem(k,"1");var b=JSON.stringify({s:s});if(navigator.sendBeacon)navigator.sendBeacon("/api/pv",new Blob([b],{type:"application/json"}));else fetch("/api/pv",{method:"POST",headers:{"Content-Type":"application/json"},body:b,keepalive:true})}catch(e){}})();</script>`;

// põe o contador no HTML (uma vez só), logo antes do </body>
export function withPv(html) {
  if (typeof html !== "string" || html.includes("data-skadi-pv")) return html;
  const i = html.toLowerCase().lastIndexOf("</body>");
  return i >= 0 ? html.slice(0, i) + PV_SNIPPET + "\n" + html.slice(i) : html + "\n" + PV_SNIPPET + "\n";
}
