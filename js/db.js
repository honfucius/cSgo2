(() => {
    const dbPromise = new Promise((resolve, reject) => {
        const request = indexedDB.open('CS2SimDB', 5);
        request.onupgradeneeded = (e) => {
            const db = e.target.result;
            if (!db.objectStoreNames.contains('gameState')) {
                db.createObjectStore('gameState');
            }
        };
        request.onsuccess = (e) => resolve(e.target.result);
        request.onerror = (e) => reject(e.target.error);
    });

    function save(key, data) {
        dbPromise.then(db => {
            const tx = db.transaction('gameState', 'readwrite');
            tx.objectStore('gameState').put(data, key);
        }).catch(console.error);
    }

    async function load(key) {
        try {
            const db = await dbPromise;
            return new Promise((resolve) => {
                const tx = db.transaction('gameState', 'readonly');
                const request = tx.objectStore('gameState').get(key);
                request.onsuccess = (e) => resolve(e.target.result);
                request.onerror = () => resolve(null);
            });
        } catch (e) {
            return null;
        }
    }

    CS2.db = { save, load };
})();
