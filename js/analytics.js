/**
 * Invisible, cookieless visit counting with GoatCounter (https://www.goatcounter.com).
 * Nothing is shown on the page. Set GOATCOUNTER_CODE to the site code chosen at
 * signup (the "xyz" in xyz.goatcounter.com); while it is empty, nothing is loaded.
 *
 * The hostname is prepended to the path, so visits to nanospec-lab.github.io and
 * lucareim.github.io appear separately in the GoatCounter dashboard.
 * Local development (localhost, file://) is never counted by GoatCounter.
 * See privacy.html for what is collected.
 */
const GOATCOUNTER_CODE = 'nanospec-lab';

if (GOATCOUNTER_CODE) {
  window.goatcounter = { path: (p) => location.host + p };
  const s = document.createElement('script');
  s.async = true;
  s.src = 'https://gc.zgo.at/count.js';
  s.dataset.goatcounter = `https://${GOATCOUNTER_CODE}.goatcounter.com/count`;
  document.head.appendChild(s);
}
