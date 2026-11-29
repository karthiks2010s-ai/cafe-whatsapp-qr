import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import QRCode from 'qrcode';
import {
  getChatMessages,
  getState,
  subscribeEvents,
  toggleMenuItem,
  updateOrderStatus
} from './store.js';
import {
  handleIncomingMessage,
  isCloudApiConfigured,
  notifyOrderStatusChange
} from './whatsapp.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.join(__dirname, '..');
const ENV_PATH = path.join(ROOT_DIR, '.env');

if (fs.existsSync(ENV_PATH) && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile(ENV_PATH);
}

const app = express();
const PORT = Number(process.env.PORT || 3000);

app.use(express.json());
app.use(express.static(path.join(ROOT_DIR, 'public')));

app.get('/health', (req, res) => {
  res.json({ ok: true, uptime: process.uptime() });
});

// --- Meta WhatsApp Cloud API Webhook ---
app.get('/webhook', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  const verifyToken = process.env.WHATSAPP_VERIFY_TOKEN || 'cafe_qr_verify_123';

  if (mode === 'subscribe' && token === verifyToken) {
    return res.status(200).send(challenge);
  }
  return res.sendStatus(403);
});

app.post('/webhook', async (req, res) => {
  try {
    const entry = req.body?.entry?.[0];
    const change = entry?.changes?.[0];
    const value = change?.value;
    const message = value?.messages?.[0];

    if (message) {
      const from = message.from;
      const customerName = value?.contacts?.[0]?.profile?.name || 'Guest';
      const text = message.text?.body || '';
      const interactiveId =
        message.interactive?.button_reply?.id ||
        message.interactive?.list_reply?.id ||
        '';

      await handleIncomingMessage({ from, customerName, text, interactiveId });
    }
    res.sendStatus(200);
  } catch (err) {
    console.error('Webhook processing error:', err);
    res.sendStatus(500);
  }
});

// --- Cafe Live Orders Dashboard & Menu APIs ---
app.get('/api/state', (req, res) => {
  res.json({
    ...getState(),
    cloudApiConfigured: isCloudApiConfigured()
  });
});

app.get('/api/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();
  subscribeEvents(res);
});

app.post('/api/orders/:id/status', async (req, res) => {
  const { status } = req.body || {};
  const result = updateOrderStatus(req.params.id, status);
  if (result.error) {
    return res.status(400).json({ error: result.error });
  }
  await notifyOrderStatusChange(result.order);
  res.json(result.order);
});

app.post('/api/menu/:id/toggle', (req, res) => {
  const item = toggleMenuItem(req.params.id);
  if (!item) {
    return res.status(404).json({ error: 'Menu item not found' });
  }
  res.json(item);
});

// --- Per-Table & Takeaway QR Code Generator ---
app.get('/api/qrs', async (req, res) => {
  const { cafe } = getState();
  const baseUrl = `${req.protocol}://${req.get('host')}`;

  const qrs = await Promise.all(
    cafe.tables.map(async (table) => {
      const prefillText =
        table === 'Takeaway'
          ? 'Hi, I want to place a Takeaway order'
          : `Hi, I'm at ${table}`;
      const whatsappUrl = `https://wa.me/${cafe.whatsappNumber}?text=${encodeURIComponent(prefillText)}`;
      const simulatorUrl = `${baseUrl}/simulator.html?table=${encodeURIComponent(table)}`;
      const qrDataUrl = await QRCode.toDataURL(whatsappUrl, { width: 280, margin: 2 });

      return {
        table,
        prefillText,
        whatsappUrl,
        simulatorUrl,
        qrDataUrl
      };
    })
  );

  res.json({ cafe, qrs });
});

// --- Local WhatsApp Customer Simulator APIs ---
app.get('/api/simulator/messages', (req, res) => {
  const phone = req.query.phone || '919999900001';
  res.json({ phone, messages: getChatMessages(String(phone)) });
});

app.post('/api/simulator/send', async (req, res) => {
  const {
    phone = '919999900001',
    customerName = 'Walk-in Customer',
    text = '',
    interactiveId = '',
    items = []
  } = req.body || {};

  await handleIncomingMessage({
    from: String(phone),
    customerName,
    text,
    interactiveId,
    items
  });

  res.json({ phone, messages: getChatMessages(String(phone)) });
});

app.listen(PORT, () => {
  console.log(`Cafe WhatsApp QR server running at http://localhost:${PORT}`);
  console.log(`- Live Orders Dashboard: http://localhost:${PORT}/`);
  console.log(`- Table QR Codes:        http://localhost:${PORT}/qrs.html`);
  console.log(`- WhatsApp Simulator:    http://localhost:${PORT}/simulator.html`);
});
