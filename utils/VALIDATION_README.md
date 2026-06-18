# Meta Ads Validation System

This document describes the validation system that ensures compatibility between Campaign → Ad Set → Ad Creative.

## Overview

The validation system prevents Meta API Error 100 (Invalid promoted object / CTA) by enforcing strict rules at each step of the ad creation process.

## Validation Rules

### Campaign → Ad Set Validation

The `destination_type` of an Ad Set MUST match the Campaign's objective:

- **OUTCOME_TRAFFIC** → Only allows `WEBSITE` destination
- **LEAD_GENERATION** → Only allows `LEAD_FORM` destination  
- **APP_INSTALLS** → Only allows `APP` destination
- **CONVERSIONS** → Only allows `WEBSITE` destination

### Ad Set → Ad Creative Validation

The Ad Creative MUST match the Ad Set's `destination_type`:

#### WEBSITE Destination
- **Required**: `page_id`, `link_data.link`
- **Allowed CTAs**: LEARN_MORE, SIGN_UP, SHOP_NOW, BOOK_TRAVEL, CONTACT_US, GET_QUOTE, SUBSCRIBE, APPLY_NOW, BUY_NOW, DONATE_NOW, NO_BUTTON, CALL_NOW, GET_DIRECTIONS, MESSAGE_PAGE, LIKE_PAGE, WATCH_VIDEO
- **Not Allowed**: App-related fields, DOWNLOAD CTA

#### APP Destination
- **Required**: `object_store_url` or `app_id` in `link_data`
- **Allowed CTAs**: DOWNLOAD, INSTALL_APP, USE_APP, INSTALL_MOBILE_APP, PLAY_GAME
- **Not Allowed**: Regular website URLs, Website-specific CTAs

#### LEAD_FORM Destination
- **Required**: `lead_gen_form_id` or `page_id`
- **Allowed CTAs**: SIGN_UP, APPLY_NOW, LEARN_MORE
- **Not Allowed**: Website URLs in `link_data.link`, App-related fields

## API Endpoints

### Validation Info Endpoint
`GET /adsets/validation-info?campaignObjective=OUTCOME_TRAFFIC&destinationType=WEBSITE`

Returns:
- All campaign objectives
- All destination types
- Allowed destination types for a campaign objective (if provided)
- Allowed CTA types for a destination type (if provided)

### Ad Set Endpoints
- `GET /adsets/:adsetId` - Returns adset with `destination_type` and `allowed_cta_types`
- `GET /adsets/all?campaignId=xxx` - Returns adsets with `destination_type` and `allowed_cta_types`

## Usage

### Creating an Ad Set

```javascript
POST /adsets
{
  "campaignId": "123456789",
  "destinationType": "WEBSITE", // Must match campaign objective
  "name": "My Ad Set",
  // ... other fields
}
```

### Creating an Ad

The system automatically validates:
1. Ad Set's `destination_type` (inferred from `promoted_object` or campaign objective)
2. Creative's `object_story_spec` matches the destination type
3. CTA type is allowed for the destination type

```javascript
POST /ads
{
  "adsetId": "123456789",
  "name": "My Ad",
  "creative": {
    "object_story_spec": {
      "page_id": "123456789",
      "link_data": {
        "link": "https://example.com",
        "call_to_action": {
          "type": "LEARN_MORE" // Must be allowed for WEBSITE
        }
      }
    }
  }
}
```

## Error Messages

The system provides descriptive error messages:

- `"Campaign objective OUTCOME_TRAFFIC only supports destination types: WEBSITE. Provided: APP"`
- `"CTA type "DOWNLOAD" is not allowed for WEBSITE destination. Allowed: LEARN_MORE, SIGN_UP, ..."`
- `"page_id is required for WEBSITE destination ads"`
- `"link_data.link is not allowed for LEAD_FORM destination ads. Use lead_gen_form_id instead."`

## Files

- `backend/utils/metaValidation.js` - Validation constants and functions
- `backend/controllers/meta/adset.controller.js` - Ad Set validation
- `backend/controllers/meta/ad.controller.js` - Ad Creative validation

