import {
  addChatMessage,
  addItemsToCart,
  addToCart,
  clearCart,
  createOrder,
  getCart,
  getCartSummary,
  getMenu,
  getOrder,
  getState,
  setCartTable,
  toggleMenuItem,
  updateOrderStatus
} from './store.js';

export function isCloudApiConfigured() {
  return Boolean(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID);
}

/**
 * Sends a WhatsApp payload via Meta Cloud API (when configured)
 * and always logs it locally for the built-in Simulator.
 */
export async function sendWhatsAppPayload(to, payload) {
  addChatMessage(to, 'outbound', payload);

  if (!isCloudApiConfigured()) {
    return { simulated: true };
  }

  const url = `https://graph.facebook.com/v21.0/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`;
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      ...payload
    })
  });

  if (!response.ok) {
    const errText = await response.text();
    console.error('WhatsApp API error:', response.status, errText);
  }

  return { simulated: false, ok: response.ok };
}

function sendText(to, body) {
  return sendWhatsAppPayload(to, {
    type: 'text',
    text: { body }
  });
}

function sendButtons(to, bodyText, buttons) {
  return sendWhatsAppPayload(to, {
    type: 'interactive',
    interactive: {
      type: 'button',
      body: { text: bodyText },
      action: {
        buttons: buttons.slice(0, 3).map((b) => ({
          type: 'reply',
          reply: { id: b.id, title: b.title.slice(0, 20) }
        }))
      }
    }
  });
}

/**
 * Builds an interactive WhatsApp List Menu grouped by category,
 * automatically hiding sold-out items.
 */
export async function sendMenu(to, tableLabel) {
  const { cafe } = getState();
  const inStockItems = getMenu().filter((item) => item.inStock);

  if (inStockItems.length === 0) {
    return sendText(to, `Sorry! Everything at ${cafe.name} is currently sold out. Please check at the counter.`);
  }

  const grouped = new Map();
  for (const item of inStockItems) {
    if (!grouped.has(item.category)) grouped.set(item.category, []);
    grouped.get(item.category).push(item);
  }

  const sections = [];
  for (const [category, items] of grouped.entries()) {
    sections.push({
      title: category.slice(0, 24),
      rows: items.slice(0, 10).map((item) => ({
        id: `add_${item.id}`,
        title: `${item.name}`.slice(0, 24),
        description: `${cafe.currency}${item.price} - ${item.description}`.slice(0, 72)
      }))
    });
  }

  return sendWhatsAppPayload(to, {
    type: 'interactive',
    interactive: {
      type: 'list',
      header: { type: 'text', text: `${cafe.name}` },
      body: {
        text: `Welcome! You are ordering for *${tableLabel}*.\nTap *View Menu* below to pick items and add them to your cart.`
      },
      footer: { text: 'Tap an item to add it to your cart' },
      action: {
        button: 'View Menu',
        sections
      }
    }
  });
}

function parseTableFromText(text) {
  const tableMatch = text.match(/table\s*#?\s*(\d+)/i);
  if (tableMatch) return `Table ${tableMatch[1]}`;
  if (/takeaway|pickup|parcel/i.test(text)) return 'Takeaway';
  return null;
}

function formatCartText(summary, currency) {
  const lines = summary.items.map(
    (item) => `• ${item.qty}x ${item.name} — ${currency}${item.subtotal}`
  );
  return `*Your Cart (${summary.table})*\n${lines.join('\n')}\n\n*Total: ${currency}${summary.total}*`;
}

function getOwnerPhone() {
  return (process.env.OWNER_WHATSAPP_NUMBER || '').trim();
}

export async function notifyOwnerNewOrder(order) {
  const ownerPhone = getOwnerPhone();
  if (!ownerPhone) return;
  const { cafe } = getState();
  const lines = order.items.map((i) => `• ${i.qty}x ${i.name}`).join('\n');
  await sendButtons(
    ownerPhone,
    `*New Order #${order.id}* (${order.table})\nPayment: *${order.paymentMethod}*\n\n${lines}\n*Total: ${cafe.currency}${order.total}*`,
    [
      { id: `owner_preparing_${order.id}`, title: 'Accept (Preparing)' },
      { id: `owner_cancel_${order.id}`, title: 'Cancel Order' },
      { id: 'owner_stock', title: 'Manage Stock' }
    ]
  );
}

async function sendOwnerStockMenu(ownerPhone) {
  const { cafe } = getState();
  const items = getMenu();
  const rows = items.slice(0, 10).map((item) => ({
    id: `owner_toggle_${item.id}`,
    title: `${item.inStock ? '✅' : '❌'} ${item.name}`.slice(0, 24),
    description: `${cafe.currency}${item.price} — Tap to mark ${item.inStock ? 'Sold Out' : 'In Stock'}`.slice(0, 72)
  }));
  await sendWhatsAppPayload(ownerPhone, {
    type: 'interactive',
    interactive: {
      type: 'list',
      header: { type: 'text', text: 'Owner Stock Control' },
      body: { text: 'Tap any item below to toggle *In Stock / Sold Out*.' },
      action: {
        button: 'Toggle Items',
        sections: [{ title: 'Menu Items', rows }]
      }
    }
  });
}

async function handleOwnerAction(from, actionId, cleanText) {
  if (actionId === 'owner_stock' || /^(admin|stock|manage)$/i.test(cleanText)) {
    return sendOwnerStockMenu(from);
  }

  if (actionId.startsWith('owner_toggle_')) {
    const itemId = actionId.replace('owner_toggle_', '');
    const item = toggleMenuItem(itemId);
    if (!item) return sendText(from, 'Item not found.');
    return sendButtons(
      from,
      `*${item.name}* is now *${item.inStock ? 'In Stock' : 'Sold Out'}*.`,
      [{ id: 'owner_stock', title: 'Manage Stock' }]
    );
  }

  const statusMatch = actionId.match(/^owner_(preparing|ready|completed|cancel)_(\d+)$/);
  if (statusMatch) {
    const nextStatus = statusMatch[1] === 'cancel' ? 'cancelled' : statusMatch[1];
    const orderId = statusMatch[2];
    const result = updateOrderStatus(orderId, nextStatus);
    if (result.error) return sendText(from, result.error);

    await notifyOrderStatusChange(result.order);

    if (nextStatus === 'preparing') {
      return sendButtons(
        from,
        `Order *#${orderId}* (${result.order.table}) marked *Preparing*. Customer notified.`,
        [{ id: `owner_ready_${orderId}`, title: 'Mark Ready' }]
      );
    }
    if (nextStatus === 'ready') {
      return sendButtons(
        from,
        `Order *#${orderId}* (${result.order.table}) marked *Ready*. Customer notified.`,
        [{ id: `owner_completed_${orderId}`, title: 'Complete' }]
      );
    }
    return sendText(from, `Order *#${orderId}* is now *${nextStatus}*.`);
  }

  return null;
}

/**
 * Handles any incoming WhatsApp message (text, list selection, or button tap).
 */
export async function handleIncomingMessage({ from, customerName = 'Guest', text = '', interactiveId = '', items = [] }) {
  addChatMessage(from, 'inbound', { text, interactiveId, items });

  const { cafe } = getState();
  const actionId = interactiveId || '';
  const cleanText = text.trim();

  // 0. Owner WhatsApp management commands (when sent from OWNER_WHATSAPP_NUMBER)
  const ownerPhone = getOwnerPhone();
  if (ownerPhone && from === ownerPhone) {
    const handled = await handleOwnerAction(from, actionId, cleanText);
    if (handled !== null) return handled;
  }

  // 1a. Batch add multiple items at once (from Mini Cafe Page / Flow)
  if (actionId === 'add_batch' && Array.isArray(items)) {
    const result = addItemsToCart(from, items);
    if (result.error) {
      return sendButtons(from, result.error, [{ id: 'open_menu', title: 'View Menu' }]);
    }
    const summary = getCartSummary(from);
    return sendButtons(
      from,
      `Added *${result.added.map((a) => `${a.qty}x ${a.name}`).join(', ')}*!\n\n${formatCartText(summary, cafe.currency)}`,
      [
        { id: 'checkout', title: 'Place Order' },
        { id: 'open_menu', title: 'Add More' },
        { id: 'clear_cart', title: 'Clear Cart' }
      ]
    );
  }

  // 1b. Add single item to cart
  if (actionId.startsWith('add_')) {
    const itemId = actionId.replace('add_', '');
    const result = addToCart(from, itemId);
    if (result.error) {
      return sendButtons(from, result.error, [{ id: 'open_menu', title: 'View Menu' }]);
    }
    const summary = getCartSummary(from);
    return sendButtons(
      from,
      `Added *${result.addedItem.name}*!\n\n${formatCartText(summary, cafe.currency)}`,
      [
        { id: 'checkout', title: 'Place Order' },
        { id: 'open_menu', title: 'Add More' },
        { id: 'clear_cart', title: 'Clear Cart' }
      ]
    );
  }

  // 2. Open menu
  if (actionId === 'open_menu') {
    const cart = getCart(from);
    return sendMenu(from, cart.table);
  }

  // 3. Clear cart
  if (actionId === 'clear_cart') {
    clearCart(from);
    return sendButtons(from, 'Your cart has been cleared.', [{ id: 'open_menu', title: 'View Menu' }]);
  }

  // 4. Checkout -> Choose payment method
  if (actionId === 'checkout') {
    const summary = getCartSummary(from);
    if (summary.items.length === 0) {
      return sendButtons(from, 'Your cart is empty.', [{ id: 'open_menu', title: 'View Menu' }]);
    }
    return sendButtons(
      from,
      `${formatCartText(summary, cafe.currency)}\n\nHow would you like to pay?`,
      [
        { id: 'pay_counter', title: 'Pay at Counter' },
        { id: 'pay_upi', title: 'Pay Now (UPI)' },
        { id: 'open_menu', title: 'Add More' }
      ]
    );
  }

  // 5. Finalize order
  if (actionId === 'pay_counter' || actionId === 'pay_upi') {
    const paymentMethod = actionId === 'pay_upi' ? 'UPI' : 'Pay at Counter';
    const order = createOrder({ phone: from, customerName, paymentMethod });
    if (!order) {
      return sendButtons(from, 'Your cart is empty.', [{ id: 'open_menu', title: 'View Menu' }]);
    }

    const lines = order.items.map((i) => `• ${i.qty}x ${i.name} (${cafe.currency}${i.subtotal})`).join('\n');
    const upiNote =
      paymentMethod === 'UPI'
        ? `\n\nUPI ID: *${cafe.upiId}* (Amount: ${cafe.currency}${order.total})`
        : '';

    await notifyOwnerNewOrder(order);

    return sendButtons(
      from,
      `*Order Confirmed! #${order.id}*\nLocation: *${order.table}*\nStatus: *Pending*\nPayment: *${order.paymentMethod}*\n\n${lines}\n*Total: ${cafe.currency}${order.total}*${upiNote}\n\nYou can cancel below before the kitchen starts preparing.`,
      [
        { id: `cancel_${order.id}`, title: 'Cancel Order' },
        { id: `status_${order.id}`, title: 'Check Status' }
      ]
    );
  }

  // 6. Smart Cancel Order (locked once preparing starts!)
  if (actionId.startsWith('cancel_')) {
    const orderId = actionId.replace('cancel_', '');
    const order = getOrder(orderId);
    if (!order) {
      return sendText(from, `Order #${orderId} was not found.`);
    }
    if (order.status === 'cancelled') {
      return sendText(from, `Order #${order.id} is already cancelled.`);
    }
    if (order.status !== 'pending') {
      return sendText(
        from,
        `Sorry! Order #${order.id} is already *${order.status}* and can no longer be cancelled here. Please speak to the counter.`
      );
    }

    updateOrderStatus(order.id, 'cancelled');
    const ownerPhone = getOwnerPhone();
    if (ownerPhone) {
      await sendText(ownerPhone, `Order *#${order.id}* (${order.table}) was *cancelled by the customer*.`);
    }
    return sendButtons(
      from,
      `Order #${order.id} has been *cancelled*.`,
      [{ id: 'open_menu', title: 'Order Again' }]
    );
  }

  // 7. Check Status
  if (actionId.startsWith('status_')) {
    const orderId = actionId.replace('status_', '');
    const order = getOrder(orderId);
    if (!order) {
      return sendText(from, `Order #${orderId} was not found.`);
    }
    const statusMap = {
      pending: 'Pending (Waiting for kitchen)',
      preparing: 'Preparing (Being made now)',
      ready: 'Ready!',
      completed: 'Completed',
      cancelled: 'Cancelled'
    };
    return sendText(from, `Order *#${order.id}* (${order.table}) status: *${statusMap[order.status] || order.status}*`);
  }

  // 8. Text messages (e.g., QR scan pre-filled "Hi, I'm at Table 3")
  const detectedTable = parseTableFromText(cleanText);
  if (detectedTable) {
    setCartTable(from, detectedTable);
    return sendMenu(from, detectedTable);
  }

  const cart = getCart(from);
  return sendMenu(from, cart.table);
}

/**
 * Automatically notifies the customer on WhatsApp when staff updates order status.
 */
export async function notifyOrderStatusChange(order) {
  const { cafe } = getState();
  if (order.status === 'preparing') {
    await sendText(
      order.customerPhone,
      `Your order *#${order.id}* (${order.table}) is now *being prepared*!`
    );
  } else if (order.status === 'ready') {
    const msg =
      order.table === 'Takeaway'
        ? `Order *#${order.id}* is *READY for pickup* at the ${cafe.name} counter!`
        : `Order *#${order.id}* for *${order.table}* is *READY* and coming to you!`;
    await sendText(order.customerPhone, msg);
  } else if (order.status === 'cancelled') {
    await sendText(
      order.customerPhone,
      `Order *#${order.id}* (${order.table}) was cancelled by the cafe.`
    );
  }
}
