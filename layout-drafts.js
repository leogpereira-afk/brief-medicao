/* Rascunhos locais por usuário. Nunca contém credenciais nem substitui o servidor. */
const LAYOUT_DRAFTS = (() => {
  let db;
  async function open() {
    if (db) return db;
    db = await new Promise((resolve, reject) => {
      const r = indexedDB.open('impresilk-layout-drafts', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('drafts');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
      r.onblocked = () => reject(new Error('Armazenamento ocupado'));
    });
    return db;
  }
  async function read(key) {
    const d = await open();
    return new Promise((resolve, reject) => {
      const r = d.transaction('drafts').objectStore('drafts').get(key);
      r.onsuccess = () => resolve(r.result || null); r.onerror = () => reject(r.error);
    });
  }
  async function write(key, value, expectedRevision) {
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw new Error('Revisão ausente.');
    const d = await open();
    return new Promise((resolve, reject) => {
      // A leitura e a gravação usam A MESMA transação exclusiva. Duas abas
      // com a mesma revisão não podem ambas anunciar que salvaram.
      const tx = d.transaction('drafts', 'readwrite');
      const store = tx.objectStore('drafts');
      const atual = store.get(key);
      const revision = expectedRevision + 1;
      let falha;
      atual.onsuccess = () => {
        try {
          if ((atual.result?.revision ?? 0) !== expectedRevision) {
            const erro = new Error('O rascunho mudou em outra aba.');
            erro.name = 'ConflitoRascunho';
            throw erro;
          }
          store.put({...value, revision}, key);
        } catch (erro) {
          falha = erro;
          tx.abort();
        }
      };
      tx.oncomplete = () => resolve(revision);
      tx.onerror = tx.onabort = () => reject(falha || tx.error || new Error('Gravação interrompida.'));
    });
  }
  return { read, write };
})();
