const express = require('express');
const router = express.Router();
const ClickToLeadFormService = require('../services/ClickToLeadForm');
const WhatsAppMarketingService = require('../../services/whatsappMarketing/WhatsAppMarketingService');

// Webhook verification (GET request) - Meta requires this for webhook setup
router.get('/lead-ads', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  // Verify token (you should set this in your environment variables)
  const verifyToken = process.env.WEBHOOK_VERIFY_TOKEN || 'your_verify_token_here';

  console.log('Webhook verification request:', {
    mode,
    token: token ? token.substring(0, 10) + '...' : 'missing',
    challenge,
    verifyToken: verifyToken ? verifyToken.substring(0, 10) + '...' : 'missing'
  });

  if (mode === 'subscribe' && token === verifyToken) {
    console.log('Webhook verified successfully');
    res.status(200).send(challenge);
  } else {
    console.log('Webhook verification failed');
    res.sendStatus(403);
  }
});

// Webhook endpoint (POST request) - receives lead data from Meta
// According to Meta docs: object can be 'page' or 'leadgen', entry contains changes
router.post('/lead-ads', async (req, res) => {
  try {
    const body = req.body;
    console.log('Webhook received:', JSON.stringify(body, null, 2));

    // Handle both 'page' and 'leadgen' object types
    if (body.object === 'page' || body.object === 'leadgen') {
      const entries = body.entry || [];
      
      for (const entry of entries) {
        const changes = entry.changes || [];
        
        for (const change of changes) {
          if (change.field === 'leadgen') {
            const leadgenId = change.value.leadgen_id;
            const formId = change.value.form_id;
            const pageId = change.value.page_id;
            const adgroupId = change.value.adgroup_id;
            const adId = change.value.ad_id;
            const createdTime = change.value.created_time;

            console.log('New lead received:', {
              leadgenId,
              formId,
              pageId,
              adgroupId,
              adId,
              createdTime
            });

            // TODO: Store lead data in your database
            // TODO: You can fetch full lead details here if you have user_token stored
            // Example:
            // const userToken = await getStoredTokenForPage(pageId);
            // if (userToken) {
            //   const leadDetails = await ClickToLeadFormService.retrieveLeadById(leadgenId, userToken, pageId);
            //   console.log('Full lead details:', leadDetails);
            //   // Store in database or send to CRM
            // }
          }
        }
      }
    }

    // Always return 200 to acknowledge receipt
    res.status(200).send('EVENT_RECEIVED');
  } catch (error) {
    console.error('Webhook error:', error);
    // Still return 200 to prevent Facebook from retrying
    res.status(200).send('EVENT_RECEIVED');
  }
});

// ============================================
// WhatsApp Webhooks
// ============================================

// WhatsApp webhook verification (GET request)
router.get('/whatsapp', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  console.log('[WhatsApp Webhook GET] query (full):', JSON.stringify(req.query, null, 2));
  console.log('[WhatsApp Webhook GET] parsed:', {
    'hub.mode': mode,
    'hub.challenge': challenge ? '(present)' : 'missing',
    'hub.verify_token': token ? `${String(token).slice(0, 6)}…(len ${String(token).length})` : 'missing',
  });

  const verifyToken = WhatsAppMarketingService.getWebhookVerifyToken();

  if (mode === 'subscribe' && token === verifyToken) {
    console.log('[WhatsApp Webhook GET] verified OK, returning challenge');
    res.status(200).send(challenge);
  } else {
    console.log('[WhatsApp Webhook GET] verification failed', {
      modeOk: mode === 'subscribe',
      tokenMatch: token === verifyToken,
      expectedTokenLen: verifyToken ? String(verifyToken).length : 0,
    });
    res.sendStatus(403);
  }
});

// WhatsApp webhook endpoint (POST request) - receives messages
router.post('/whatsapp', async (req, res) => {
  try {
    const signature = req.headers['x-hub-signature-256'];
    const webhookSecret = process.env.WHATSAPP_WEBHOOK_SECRET;

    console.log('[WhatsApp Webhook POST] headers (subset):', {
      'content-type': req.headers['content-type'],
      'x-hub-signature-256': signature
        ? `${String(signature).slice(0, 18)}…(len ${String(signature).length})`
        : 'missing',
      signatureCheckEnabled: !!webhookSecret,
    });

    // Verify webhook signature (optional but recommended)
    if (webhookSecret) {
      const rawBody = req.rawBody || JSON.stringify(req.body);
      const isValid = WhatsAppMarketingService.verifyWebhookSignature(
        rawBody,
        signature,
        webhookSecret
      );

      if (!isValid) {
        console.error('[WhatsApp Webhook POST] Invalid signature (rawBody length:', rawBody?.length ?? 0, ')');
        return res.sendStatus(403);
      }
    }

    const body = req.body;
    console.log('[WhatsApp Webhook POST] body (full JSON):', JSON.stringify(body, null, 2));
    console.log('[WhatsApp Webhook POST] summary:', {
      object: body?.object,
      entryCount: Array.isArray(body?.entry) ? body.entry.length : 0,
    });

    if (body.object === 'whatsapp_business_account') {
      const entries = body.entry || [];

      for (const entry of entries) {
        const changes = entry.changes || [];

        for (const change of changes) {
          if (change.field === 'messages') {
            await WhatsAppMarketingService.processWebhookMessage({
              entry: [{
                changes: [change],
                id: entry.id,
                time: entry.time,
              }],
            });
          }
        }
      }
    }

    res.status(200).send('EVENT_RECEIVED');
  } catch (error) {
    console.error('WhatsApp webhook error:', error);
    res.status(200).send('EVENT_RECEIVED');
  }
});

module.exports = router;

