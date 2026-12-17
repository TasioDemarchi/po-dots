import { Store } from './store.ts';

const store = new Store(process.env.PO_DOTS_DB ?? '.data/po-dots.db');
store.close();
console.log('Esquema SQLite listo.');
