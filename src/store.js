import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_PATH = path.join(DATA_DIR, 'db.json');

const DEFAULT_DATA = {
  cafe: {
    name: process.env.CAFE_NAME || 'Neighborhood Brew Cafe',
    whatsappNumber: process.env.CAFE_WHATSAPP_NUMBER || '919876543210',
    upiId: process.env.UPI_ID || 'cafe@upi',
    currency: '₹',
    tables: ['Table 1', 'Table 2', 'Table 3', 'Table 4', 'Table 5', 'Table 6', 'Takeaway']
  },
  nextOrderNumber: 101,
  menu: [
    { id: 'c1', category: 'Coffee', name: 'Hot Espresso', price: 90, description: 'Rich single-shot espresso', inStock: true },
    { id: 'c2', category: 'Coffee', name: 'Cappuccino', price: 130, description: 'Espresso with steamed milk foam', inStock: true },
    { id: 'c3', category: 'Coffee', name: 'Classic Cold Coffee', price: 150, description: 'Chilled blended coffee with ice cream', inStock: true },
    { id: 'd1', category: 'Cold Drinks', name: 'Iced Lemon Tea', price: 100, description: 'Refreshing brewed iced tea with lemon', inStock: true },
    { id: 'd2', category: 'Cold Drinks', name: 'Mango Shake', price: 140, description: 'Thick creamy mango milkshake', inStock: true },
    { id: 's1', category: 'Snacks', name: 'Veg Grilled Sandwich', price: 120, description: 'Crispy toasted sandwich with mint chutney', inStock: true },
    { id: 's2', category: 'Snacks', name: 'Cheese Garlic Bread', price: 110, description: '4 pcs toasted with mozzarella & herbs', inStock: true },
    { id: 's3', category: 'Snacks', name: 'Chocolate Brownie', price: 95, description: 'Warm fudgy walnut brownie', inStock: true }
  ],
  orders: [],
  carts: {},
  chats: {}
};

function ensureDb() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DB_PATH)) {
    fs.writeFileSync(DB_PATH, JSON.stringify(DEFAULT_DATA, null, 2), 'utf8');
  }
}

function readDb() {
  ensureDb();
  return JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
}

function writeDb(db) {
  ensureDb();
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2), 'utf8');
}

const sseClients = new Set();

export function subscribeEvents(res) {
  sseClients.add(res);
  res.on('close', () => sseClients.delete(res));
}

export function broadcastEvent(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const client of sseClients) {
    client.write(payload);
  }
}

export function getState() {
  const db = readDb();
  return {
    cafe: {
      ...db.cafe,
      name: process.env.CAFE_NAME || db.cafe.name,
      whatsappNumber: process.env.CAFE_WHATSAPP_NUMBER || db.cafe.whatsappNumber,
      upiId: process.env.UPI_ID || db.cafe.upiId
    },
    menu: db.menu,
    orders: db.orders
  };
}

export function getMenu() {
  return readDb().menu;
}

export function toggleMenuItem(itemId) {
  const db = readDb();
  const item = db.menu.find((m) => m.id === itemId);
  if (!item) return null;
  item.inStock = !item.inStock;
  writeDb(db);
  broadcastEvent('menu_updated', db.menu);
  return item;
}

export function getCart(phone) {
  const db = readDb();
  return db.carts[phone] || { table: 'Takeaway', items: [] };
}

export function setCartTable(phone, table) {
  const db = readDb();
  if (!db.carts[phone]) {
    db.carts[phone] = { table, items: [] };
  } else {
    db.carts[phone].table = table;
  }
  writeDb(db);
  return db.carts[phone];
}

export function addToCart(phone, itemId) {
  const db = readDb();
  const menuItem = db.menu.find((m) => m.id === itemId && m.inStock);
  if (!menuItem) return { error: 'Item is currently sold out or unavailable.' };

  if (!db.carts[phone]) {
    db.carts[phone] = { table: 'Takeaway', items: [] };
  }
  const existing = db.carts[phone].items.find((i) => i.itemId === itemId);
  if (existing) {
    existing.qty += 1;
  } else {
    db.carts[phone].items.push({ itemId, qty: 1 });
  }
  writeDb(db);
  return { cart: db.carts[phone], addedItem: menuItem };
}

export function addItemsToCart(phone, selections) {
  const db = readDb();
  if (!db.carts[phone]) {
    db.carts[phone] = { table: 'Takeaway', items: [] };
  }

  const added = [];
  for (const { itemId, qty } of selections) {
    const count = Number(qty) || 0;
    if (count <= 0) continue;
    const menuItem = db.menu.find((m) => m.id === itemId && m.inStock);
    if (!menuItem) continue;

    const existing = db.carts[phone].items.find((i) => i.itemId === itemId);
    if (existing) {
      existing.qty += count;
    } else {
      db.carts[phone].items.push({ itemId, qty: count });
    }
    added.push({ name: menuItem.name, qty: count });
  }

  if (added.length === 0) {
    return { error: 'No available items were selected.' };
  }

  writeDb(db);
  return { cart: db.carts[phone], added };
}

export function clearCart(phone) {
  const db = readDb();
  const table = db.carts[phone]?.table || 'Takeaway';
  db.carts[phone] = { table, items: [] };
  writeDb(db);
  return db.carts[phone];
}

export function getCartSummary(phone) {
  const db = readDb();
  const cart = db.carts[phone] || { table: 'Takeaway', items: [] };
  const detailedItems = [];
  let total = 0;

  for (const entry of cart.items) {
    const item = db.menu.find((m) => m.id === entry.itemId);
    if (item && item.inStock) {
      const subtotal = item.price * entry.qty;
      total += subtotal;
      detailedItems.push({
        itemId: item.id,
        name: item.name,
        price: item.price,
        qty: entry.qty,
        subtotal
      });
    }
  }

  return { table: cart.table, items: detailedItems, total };
}

export function createOrder({ phone, customerName, paymentMethod }) {
  const db = readDb();
  const summary = getCartSummary(phone);
  if (summary.items.length === 0) return null;

  const order = {
    id: String(db.nextOrderNumber++),
    customerPhone: phone,
    customerName: customerName || 'Guest',
    table: summary.table || 'Takeaway',
    items: summary.items,
    total: summary.total,
    paymentMethod,
    status: 'pending',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };

  db.orders.unshift(order);
  db.carts[phone] = { table: summary.table, items: [] };
  writeDb(db);
  broadcastEvent('order_created', order);
  return order;
}

export function getOrder(orderId) {
  const db = readDb();
  return db.orders.find((o) => o.id === String(orderId)) || null;
}

export function updateOrderStatus(orderId, nextStatus) {
  const validStatuses = ['pending', 'preparing', 'ready', 'completed', 'cancelled'];
  if (!validStatuses.includes(nextStatus)) return { error: 'Invalid status' };

  const db = readDb();
  const order = db.orders.find((o) => o.id === String(orderId));
  if (!order) return { error: 'Order not found' };

  order.status = nextStatus;
  order.updatedAt = new Date().toISOString();
  writeDb(db);
  broadcastEvent('order_updated', order);
  return { order };
}

export function addChatMessage(phone, direction, payload) {
  const db = readDb();
  if (!db.chats[phone]) db.chats[phone] = [];
  const entry = {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    direction,
    timestamp: new Date().toISOString(),
    payload
  };
  db.chats[phone].push(entry);
  if (db.chats[phone].length > 100) {
    db.chats[phone] = db.chats[phone].slice(-100);
  }
  writeDb(db);
  broadcastEvent('chat_message', { phone, entry });
  return entry;
}

export function getChatMessages(phone) {
  const db = readDb();
  return db.chats[phone] || [];
}
