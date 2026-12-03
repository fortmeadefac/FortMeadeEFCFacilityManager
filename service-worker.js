const CACHE_NAME = "efc-tools-v37";

const CORE_FILES = [
  // Main EFC landing page
  "./",
  "./index.html",
  "./manifest.json",

  // Main branding
  "./Facility%20Manager/Apps/Icons/EFC%20Brandmark.png",
  "./Facility%20Manager/Apps/Icons/Eagle%20Logo.png",

  // App icons
  "./Facility%20Manager/Apps/Icons/Inventory.png",
  "./Facility%20Manager/Apps/Icons/Leave.png",
  "./Facility%20Manager/Apps/Icons/Visitor.png",

  // FAC
  "./Facility%20Manager/FAC/",
  "./Facility%20Manager/FAC/index.html",
  "./Facility%20Manager/FAC/pfra_calculator.html",
  "./Facility%20Manager/FAC/pfra-logic.js",

  // Fitness Access
  "./Facility%20Manager/Apps/Fitness%20Access/fitness-access.html",
  "./Facility%20Manager/Apps/Fitness%20Access/review.html",
  "./Facility%20Manager/Apps/Fitness%20Access/signature.html",
  "./Facility%20Manager/Apps/Fitness%20Access/statement.html",
  "./Facility%20Manager/Apps/Fitness%20Access/fitness-access-db.js",

  // Inventory
  "./Facility%20Manager/Apps/Inventory/inventory.html",

  // Checkout (separate page; home tile links here)
  "./Facility%20Manager/Apps/Checkout/checkout.html",

  // Leave Tracker
  "./Facility%20Manager/Apps/Leave%20Tracker/Leave.html",

  // Member Tracking: incoming / indoc / outbound + staffing (page shell only;
  // records and minimums always come from the server)
  "./Facility%20Manager/Apps/In-Out%20Processing/",
  "./Facility%20Manager/Apps/In-Out%20Processing/index.html",
  "./Facility%20Manager/Apps/In-Out%20Processing/inout-logic.js",

  // Visitor Counter
  "./Facility%20Manager/Apps/Visitor%20Counter/",
  "./Facility%20Manager/Apps/Visitor%20Counter/index.html",

  // DFAC Visitor Sign-In kiosk (public, branch only) + public DFAC analytics page.
  // Page shells only; taps queue in localStorage and analytics always come from the server.
  "./Facility%20Manager/Apps/DFAC%20Visitors/",
  "./Facility%20Manager/Apps/DFAC%20Visitors/index.html",
  "./Facility%20Manager/Apps/DFAC%20Visitors/analytics.html",
  "./Facility%20Manager/Apps/dfac-manifest.json",

  // Staff sign-in + offline session helper (no PINs or tokens are cached;
  // only the static page/script files)
  "./Staff/staff-login.html",
  "./Staff/efc-staff-session.js",
  // Staff status board: page shell only. Statuses always come from the
  // server (POST, never cached here); offline the page says so.
  "./Staff/status-board.html",
];


// -------------------------
// INSTALL
// -------------------------

self.addEventListener("install", event => {

  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => {
      return cache.addAll(CORE_FILES);
    })
  );

  self.skipWaiting();

});


// -------------------------
// ACTIVATE
// -------------------------

self.addEventListener("activate", event => {

  event.waitUntil(

    caches.keys().then(keys => {

      return Promise.all(

        keys
          .filter(key => key !== CACHE_NAME && key.indexOf("personnel-management-") !== 0)
          .map(key => caches.delete(key))

      );

    })

  );

  self.clients.claim();

});


// -------------------------
// FETCH
// -------------------------

self.addEventListener("fetch", event => {
const url = new URL(event.request.url);

// Ignore unsupported URL schemes
if (url.protocol !== "http:" && url.protocol !== "https:") {
  return;
}
  // Only handle GET requests
  if (event.request.method !== "GET") {
    return;
  }

  // -------------------------------------------------
  // PERSONNEL MANAGEMENT
  //
  // /personnel/ is a separate app with its own service worker
  // (scope ./, cache prefix personnel-management-).
  // Do not intercept or cache it. Activate also leaves
  // personnel-management- caches in place.
  // -------------------------------------------------

  if (
    url.origin === self.location.origin &&
    /(^|\/)personnel(\/|$)/.test(url.pathname)
  ) {
    return;
  }


  // -------------------------------------------------
  // 2-MILE RUN COUNTER
  //
  // This tool must always be online.
  // Do NOT serve it from cache and do NOT save it
  // to the cache.
  // -------------------------------------------------

  if (
    url.origin === self.location.origin &&
    url.pathname.includes(
      "/Facility%20Manager/FAC/2%20Mile%20Run/"
    )
  ) {

    event.respondWith(
      fetch(event.request, {
        cache: "no-store"
      })
    );

    return;

  }


  // -------------------------------------------------
  // NORMAL EFC TOOLS
  //
  // Network first.
  // Save successful responses for offline use.
  // If the network fails, use the cached version.
  // -------------------------------------------------

  event.respondWith(

    fetch(event.request)

      .then(response => {

        // Only cache successful
        // same-origin responses
        if (
          response &&
          response.status === 200 &&
          response.type === "basic"
        ) {

          const responseCopy =
            response.clone();


          caches.open(CACHE_NAME)
            .then(cache => {

              cache.put(
                event.request,
                responseCopy
              );

            });

        }

        return response;

      })


      // If internet isn't available,
      // use cached version
      .catch(() => {

        return caches.match(
          event.request
        );

      })

  );

});
