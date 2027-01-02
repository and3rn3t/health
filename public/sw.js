/* eslint-env serviceworker */
/* global self, caches, fetch, console, Response, URL */

// VitalSense Service Worker
// Provides offline functionality, caching, and background sync capabilities

// Change this only to make every browser delete what it saved. It doesn't need to
// change with each release: pages are always asked for from the site first. The
// build copies this file as it is, so a build-time variable would never be filled in.
const CACHE_VERSION = 'v2';
const STATIC_CACHE_NAME = `vitalsense-static-${CACHE_VERSION}`;
const API_CACHE_NAME = `vitalsense-api-${CACHE_VERSION}`;
const HEALTH_DATA_CACHE_NAME = `vitalsense-health-data-${CACHE_VERSION}`;
const CURRENT_CACHE_NAMES = [
  STATIC_CACHE_NAME,
  API_CACHE_NAME,
  HEALTH_DATA_CACHE_NAME,
];

// Files to cache for offline functionality
const STATIC_ASSETS = [
  '/',
  '/manifest.json',
  '/favicon.svg',
  // Hashed JS/CSS assets are cached on first fetch via cache-first strategy
  // rather than pre-cached, since filenames change per build
];

// Removed unused API_ROUTES constant

// Health data patterns for caching
const HEALTH_DATA_PATTERNS = [
  /\/api\/health-data\/.*/,
  /\/api\/metrics\/.*/,
  /\/api\/analytics\/.*/,
];

// Network-first strategies for real-time data
const NETWORK_FIRST_PATTERNS = [
  /\/api\/live-data/,
  /\/api\/emergency/,
  /\/api\/alerts/,
  /\/ws\//,
];

// Files the build names after their content, like /js/index-BDh-xO3j.js. A changed
// file gets a new name, so a saved copy can never be out of date. Anything with a
// fixed name, like /app-config.js, must not be listed here.
const BUILT_FILE_PATTERN = /^\/(?:js|css|img|assets)\//;

self.addEventListener('install', (event) => {
  console.log('[ServiceWorker] Install event');

  event.waitUntil(
    (async () => {
      // Cache static assets
      const staticCache = await caches.open(STATIC_CACHE_NAME);
      await staticCache.addAll(STATIC_ASSETS);

      // Initialize API cache
      await caches.open(API_CACHE_NAME);

      // Initialize health data cache
      await caches.open(HEALTH_DATA_CACHE_NAME);

      console.log('[ServiceWorker] Static assets cached');

      // Skip waiting to activate immediately
      self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  console.log('[ServiceWorker] Activate event');

  event.waitUntil(
    (async () => {
      // Clean up old caches
      const cacheNames = await caches.keys();
      const deletePromises = cacheNames
        .filter(
          (cacheName) =>
            cacheName.startsWith('vitalsense-') &&
            !CURRENT_CACHE_NAMES.includes(cacheName)
        )
        .map((cacheName) => caches.delete(cacheName));

      await Promise.all(deletePromises);

      // Take control of all clients
      await self.clients.claim();

      console.log('[ServiceWorker] Activated and cleaned old caches');
    })()
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Skip non-GET requests and extension requests
  if (request.method !== 'GET' || url.protocol.startsWith('chrome-extension')) {
    return;
  }

  // Handle different request types with appropriate strategies
  if (request.mode === 'navigate') {
    // A page names the built files it needs, and those are replaced with each
    // release. An old page would show old content, or nothing at all.
    event.respondWith(openPage(request));
  } else if (
    NETWORK_FIRST_PATTERNS.some((pattern) => pattern.test(url.pathname))
  ) {
    // Network-first for real-time data
    event.respondWith(networkFirst(request, API_CACHE_NAME));
  } else if (
    url.origin === self.location.origin &&
    BUILT_FILE_PATTERN.test(url.pathname)
  ) {
    // Cache-first for built files
    event.respondWith(cacheFirst(request, STATIC_CACHE_NAME));
  } else if (url.pathname.startsWith('/api/')) {
    // Stale-while-revalidate for API data
    event.respondWith(staleWhileRevalidate(request, API_CACHE_NAME));
  } else if (
    HEALTH_DATA_PATTERNS.some((pattern) => pattern.test(url.pathname))
  ) {
    // Special handling for health data
    event.respondWith(healthDataStrategy(request));
  } else {
    // Default: ask the site first, and use the saved copy only when offline
    event.respondWith(networkFirst(request, STATIC_CACHE_NAME));
  }
});

// Pages: the site's current page, or the last saved one when offline
async function openPage(request) {
  try {
    const networkResponse = await fetch(request);

    // Sign-in puts one-time values after the "?", so those addresses aren't saved
    if (networkResponse.ok && !new URL(request.url).search) {
      const cache = await caches.open(STATIC_CACHE_NAME);
      cache.put(request, networkResponse.clone());
    }

    return networkResponse;
  } catch (error) {
    console.log('[ServiceWorker] Page not reachable, trying cache:', error);

    // The start page can show every screen, so it stands in for unsaved pages
    return (
      (await caches.match(request)) ||
      (await caches.match('/')) ||
      new Response('Offline', { status: 503 })
    );
  }
}

// Network-first strategy (for real-time data and files with a fixed name)
async function networkFirst(request, cacheName) {
  try {
    const networkResponse = await fetch(request);

    if (networkResponse.ok) {
      const cache = await caches.open(cacheName);
      cache.put(request, networkResponse.clone());
    }

    return networkResponse;
  } catch (error) {
    console.log('[ServiceWorker] Network failed, trying cache:', error);

    const cachedResponse = await caches.match(request);
    if (cachedResponse) {
      return cachedResponse;
    }

    throw error;
  }
}

// Cache-first strategy (for built files)
async function cacheFirst(request, cacheName) {
  const cachedResponse = await caches.match(request);

  if (cachedResponse) {
    return cachedResponse;
  }

  try {
    const networkResponse = await fetch(request);

    if (networkResponse.ok) {
      const cache = await caches.open(cacheName);
      cache.put(request, networkResponse.clone());
    }

    return networkResponse;
  } catch (error) {
    console.log('[ServiceWorker] Failed to fetch:', request.url, error);
    throw error;
  }
}

// Stale-while-revalidate strategy (for API data)
async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cachedResponse = await cache.match(request);

  const fetchPromise = fetch(request)
    .then((networkResponse) => {
      if (networkResponse.ok) {
        cache.put(request, networkResponse.clone());
      }
      return networkResponse;
    })
    .catch((error) => {
      console.log(
        '[ServiceWorker] Network request failed:',
        request.url,
        error
      );
      return cachedResponse;
    });

  return cachedResponse || fetchPromise;
}

// Health data specific strategy
async function healthDataStrategy(request) {
  const cache = await caches.open(HEALTH_DATA_CACHE_NAME);

  try {
    const networkResponse = await fetch(request);

    if (networkResponse.ok) {
      // Cache health data with timestamp
      const responseClone = networkResponse.clone();
      const data = await responseClone.json();

      const enhancedData = {
        ...data,
        _cached: Date.now(),
        _offline: false,
      };

      const enhancedResponse = new Response(JSON.stringify(enhancedData), {
        headers: {
          'Content-Type': 'application/json',
          'X-Cache-Status': 'fresh',
        },
      });

      cache.put(request, enhancedResponse.clone());
      return enhancedResponse;
    }

    return networkResponse;
  } catch (error) {
    // Return cached data with offline indicator
    const cachedResponse = await cache.match(request);

    if (cachedResponse) {
      const cachedData = await cachedResponse.json();
      const offlineData = {
        ...cachedData,
        _offline: true,
        _lastUpdate: cachedData._cached,
      };

      return new Response(JSON.stringify(offlineData), {
        headers: {
          'Content-Type': 'application/json',
          'X-Cache-Status': 'offline',
        },
      });
    }

    throw error;
  }
}

// Background sync for health data
self.addEventListener('sync', (event) => {
  console.log('[ServiceWorker] Background sync:', event.tag);

  if (event.tag === 'health-data-sync') {
    event.waitUntil(syncHealthData());
  } else if (event.tag === 'emergency-alert-sync') {
    event.waitUntil(syncEmergencyAlerts());
  }
});

// Sync health data when connection is restored
async function syncHealthData() {
  try {
    console.log('[ServiceWorker] Syncing health data...');

    // Get pending health data from IndexedDB or local storage
    const pendingData = await getPendingHealthData();

    if (pendingData.length > 0) {
      for (const data of pendingData) {
        try {
          await fetch('/api/health-data', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(data),
          });

          // Remove from pending queue
          await removePendingHealthData(data.id);
        } catch (error) {
          console.error('[ServiceWorker] Failed to sync health data:', error);
        }
      }
    }

    console.log('[ServiceWorker] Health data sync completed');
  } catch (error) {
    console.error('[ServiceWorker] Background sync failed:', error);
  }
}

// Sync emergency alerts
async function syncEmergencyAlerts() {
  try {
    console.log('[ServiceWorker] Syncing emergency alerts...');

    const pendingAlerts = await getPendingEmergencyAlerts();

    for (const alert of pendingAlerts) {
      try {
        await fetch('/api/emergency/alert', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(alert),
        });

        await removePendingEmergencyAlert(alert.id);
      } catch (error) {
        console.error('[ServiceWorker] Failed to sync emergency alert:', error);
      }
    }
  } catch (error) {
    console.error('[ServiceWorker] Emergency alert sync failed:', error);
  }
}

// Push notification handling
self.addEventListener('push', (event) => {
  console.log('[ServiceWorker] Push received:', event);

  let notificationData = {
    title: 'VitalSense',
    body: 'New health update available',
    icon: '/icons/icon-192x192.png',
    badge: '/icons/badge-72x72.png',
    tag: 'health-update',
    requireInteraction: false,
  };

  if (event.data) {
    try {
      const data = event.data.json();
      notificationData = { ...notificationData, ...data };

      // Handle different notification types
      if (data.type === 'emergency') {
        notificationData.requireInteraction = true;
        notificationData.tag = 'emergency';
        notificationData.actions = [
          { action: 'acknowledge', title: 'Acknowledge' },
          { action: 'call-emergency', title: 'Call Emergency' },
        ];
      } else if (data.type === 'fall-risk') {
        notificationData.tag = 'fall-risk';
        notificationData.actions = [
          { action: 'view-details', title: 'View Details' },
          { action: 'dismiss', title: 'Dismiss' },
        ];
      }
    } catch (error) {
      console.error('[ServiceWorker] Failed to parse push data:', error);
    }
  }

  event.waitUntil(
    self.registration.showNotification(notificationData.title, notificationData)
  );
});

// Notification click handling
self.addEventListener('notificationclick', (event) => {
  console.log('[ServiceWorker] Notification clicked:', event);

  event.notification.close();

  const action = event.action;
  const data = event.notification.data || {};

  event.waitUntil(
    (async () => {
      // Handle different actions
      if (action === 'call-emergency') {
        // Open emergency calling interface
        await openWindow('/emergency?action=call');
      } else if (action === 'view-details') {
        // Open health details
        await openWindow('/?action=health-details&id=' + (data.id || ''));
      } else if (action === 'acknowledge') {
        // Send acknowledgment
        try {
          await fetch('/api/emergency/acknowledge', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ alertId: data.id }),
          });
        } catch (error) {
          console.error('[ServiceWorker] Failed to acknowledge alert:', error);
        }
      } else {
        // Default: open the app
        await openWindow('/');
      }
    })()
  );
});

// Helper function to open or focus app window
async function openWindow(url) {
  const clients = await self.clients.matchAll({ type: 'window' });

  // Try to focus existing window
  for (const client of clients) {
    if (client.url.includes(self.registration.scope) && 'focus' in client) {
      await client.focus();
      if (client.navigate) {
        return client.navigate(url);
      }
      return client;
    }
  }

  // Open new window
  if (self.clients.openWindow) {
    return self.clients.openWindow(url);
  }
}

// ---------------------------------------------------------------------------
// IndexedDB persistence for background sync queues
// ---------------------------------------------------------------------------

const IDB_NAME = 'vitalsense-sw';
const IDB_VERSION = 1;
const HEALTH_STORE = 'pending-health';
const ALERT_STORE = 'pending-alerts';

function openSyncDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(HEALTH_STORE)) {
        db.createObjectStore(HEALTH_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(ALERT_STORE)) {
        db.createObjectStore(ALERT_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getAllFromStore(storeName) {
  const db = await openSyncDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const req = store.getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

async function deleteFromStore(storeName, id) {
  const db = await openSyncDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const req = store.delete(id);
    req.onsuccess = () => resolve(undefined);
    req.onerror = () => reject(req.error);
  });
}

async function getPendingHealthData() {
  try {
    return await getAllFromStore(HEALTH_STORE);
  } catch {
    return [];
  }
}

async function removePendingHealthData(id) {
  try {
    await deleteFromStore(HEALTH_STORE, id);
  } catch (error) {
    console.error(
      '[ServiceWorker] Failed to remove pending health data:',
      error
    );
  }
}

async function getPendingEmergencyAlerts() {
  try {
    return await getAllFromStore(ALERT_STORE);
  } catch {
    return [];
  }
}

async function removePendingEmergencyAlert(id) {
  try {
    await deleteFromStore(ALERT_STORE, id);
  } catch (error) {
    console.error('[ServiceWorker] Failed to remove pending alert:', error);
  }
}

// Handle service worker updates
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

console.log('[ServiceWorker] VitalSense Service Worker loaded successfully');
