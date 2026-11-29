# Cafe WhatsApp QR Ordering System (MVP)

A **₹0-ready** QR-to-WhatsApp ordering system for small neighborhood cafes.

## Features Included
- **Per-Table & Takeaway QR Codes** (`/qrs.html`): Generates printable QR codes with table numbers pre-filled.
- **In-WhatsApp Mini Cafe Menu** (`src/whatsapp.js`): Interactive WhatsApp List Menu grouped by category, hiding sold-out items automatically.
- **Cart, Checkout & Payment Choice**: Add items, review cart, choose **Pay at Counter** or **Pay Now (UPI)**.
- **Smart Cancel Order**: Customers can cancel while `Pending`, and cancellation locks automatically once the cafe marks the order `Preparing`.
- **Single "Live Orders" Dashboard** (`/`): Real-time updates via Server-Sent Events (SSE), sound alert chime, 1-tap `Accept (Preparing)` → `Ready` → `Complete`, and 1-tap **Sold Out** menu toggle.
- **Built-in WhatsApp Customer Simulator** (`/simulator.html`): Test the full customer experience locally before connecting Meta's Cloud API.

## Run Locally (₹0)
```bash
npm install
npm start
```
Then open:
- Live Orders Dashboard: `http://localhost:3000/`
- Printable Table QRs: `http://localhost:3000/qrs.html`
- WhatsApp Simulator: `http://localhost:3000/simulator.html`

## Connect Meta WhatsApp Cloud API (Free Developer Sandbox)
1. Copy `.env.example` to `.env`.
2. Fill in `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `OWNER_WHATSAPP_NUMBER`, and `WHATSAPP_VERIFY_TOKEN` from your Meta Developer App.
3. Point your Meta Webhook URL to `https://<your-free-host>/webhook`.

## Deploy Free 24/7 on Render (No Laptop Needed)
This project includes a `render.yaml` Blueprint:
1. Push this folder to a GitHub repository.
2. Go to [render.com](https://render.com) → **New +** → **Blueprint** → connect your GitHub repo.
3. Enter the environment variables (`CAFE_WHATSAPP_NUMBER`, `OWNER_WHATSAPP_NUMBER`, `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`) and deploy.
4. Copy your permanent Render URL (e.g. `https://cafe-whatsapp-qr.onrender.com`) and set Meta's Webhook Callback URL to `https://cafe-whatsapp-qr.onrender.com/webhook`.

