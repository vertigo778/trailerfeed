// Google Analytics 4 and Google Tag Manager. Leave an ID empty to turn that part off.
// GA4 is loaded directly here, so don't also add a GA4 tag inside Tag Manager (that would count
// every page view twice). Use Tag Manager for any other tags. Analytics doesn't load on localhost or in
// Cloudflare preview builds.
(function () {
  // Ad attribution: remember the utm_* tags from the landing URL for this visit and copy them into
  // every newsletter form, so Buttondown records which ad (or post) each subscriber came from.
  // Runs everywhere, including localhost, because it only fills hidden form fields.
  var UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign"];
  var utm = {};
  try {
    var q = new URLSearchParams(location.search);
    var stored = JSON.parse(sessionStorage.getItem("tf_utm") || "{}");
    var fromUrl = UTM_KEYS.some(function (k) { return q.get(k); });
    UTM_KEYS.forEach(function (k) { utm[k] = (fromUrl ? q.get(k) : stored[k]) || ""; });
    if (fromUrl) sessionStorage.setItem("tf_utm", JSON.stringify(utm));
  } catch (e) { /* storage blocked: attribution just falls back to GA4 */ }
  if (utm.utm_source) {
    document.querySelectorAll(".subscribe-form").forEach(function (form) {
      UTM_KEYS.forEach(function (k) {
        if (!utm[k] || form.querySelector('input[name="' + k + '"]')) return;
        var i = document.createElement("input");
        i.type = "hidden"; i.name = k; i.value = utm[k].slice(0, 100);
        form.appendChild(i);
      });
    });
  }

  var GA_ID = "G-KT1GPWNCYR";
  var GTM_ID = "GTM-M7L9FHZ9";
  var host = location.hostname;
  if (host === "localhost" || host === "127.0.0.1" || /^[a-z0-9-]+-trailerfeed\./.test(host)) return;
  window.dataLayer = window.dataLayer || [];
  function load(src) {
    var s = document.createElement("script");
    s.async = true; s.src = src;
    document.head.appendChild(s);
  }
  if (GA_ID) {
    window.gtag = function () { window.dataLayer.push(arguments); };
    window.gtag("js", new Date());
    window.gtag("config", GA_ID);
    load("https://www.googletagmanager.com/gtag/js?id=" + encodeURIComponent(GA_ID));
    // Count ticket and watch button clicks as "affiliate_click" (kind = tickets or watch), so GA4
    // shows which titles send people to Fandango and the streamers.
    document.addEventListener("submit", function (e) {
      if (e.target.closest && e.target.closest(".subscribe-form")) {
        // form_location says which signup box was used (the /newsletter/ ad landing page or the
        // footer box). GA4 already ties the event to the visit's utm source and campaign.
        window.gtag("event", "newsletter_signup", {
          form_location: /\/newsletter\/$/.test(location.pathname) ? "landing" : "footer",
          transport_type: "beacon"
        });
      }
    });
    document.addEventListener("click", function (e) {
      var a = e.target.closest && e.target.closest("a.btn-tickets, a.btn-watch");
      if (!a) return;
      var h1 = document.querySelector("h1");
      window.gtag("event", "affiliate_click", {
        link_kind: a.classList.contains("btn-tickets") ? "tickets" : "watch",
        link_text: a.textContent, link_url: a.href,
        item_name: (h1 && h1.childNodes[0] ? h1.childNodes[0].textContent : document.title).trim(),
        transport_type: "beacon"
      });
    });
  }
  if (GTM_ID) {
    window.dataLayer.push({ "gtm.start": new Date().getTime(), event: "gtm.js" });
    load("https://www.googletagmanager.com/gtm.js?id=" + encodeURIComponent(GTM_ID));
  }
})();
