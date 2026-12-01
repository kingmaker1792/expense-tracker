# WhatsApp Management setup

The new module is local only. No WhatsApp Functions, Firestore rules, or Hosting changes have been deployed. The integration defaults to **disabled** and **test mode**.

## Meta test sender

1. In [Meta for Developers](https://developers.facebook.com/), open your Business app and add WhatsApp. In **WhatsApp > API Setup**, use the Meta test phone number first. Add the receiving number `+91 9903513996` as an approved test recipient, if this number will receive the test.
2. Copy the test **Phone Number ID** and **WhatsApp Business Account ID**. Obtain an access token with `whatsapp_business_messaging` and `whatsapp_business_management` permissions. The temporary token is suitable only for initial testing. Keep it out of Git and chat.
3. In **App settings > Basic**, obtain the **App Secret**. Choose a long random webhook verification token. Set one Firebase secret interactively on a trusted machine:

   ```powershell
   firebase functions:secrets:set MANNAM_WHATSAPP_CONFIG --project cognylync
   ```

   Enter a JSON object with these fields:

   ```json
   {"phoneNumberId":"META_TEST_PHONE_NUMBER_ID","wabaId":"TEST_WABA_ID","accessToken":"META_ACCESS_TOKEN","appSecret":"META_APP_SECRET","verifyToken":"RANDOM_VERIFY_TOKEN","graphVersion":"v27.0","testRecipients":["919903513996"],"remindersEnabled":false,"recipients":["919903513996"],"templateName":"mannam_order_reminder","language":"en_US"}
   ```

   The `recipients` and `templateName` fields are for the existing internal order reminder functions, which stay off unless `remindersEnabled` is explicitly true. The new management module uses `testRecipients` to block all other numbers while in test mode.

4. After deployment is approved, deploy the WhatsApp Functions with the Firebase CLI, then register the `whatsappWebhook` HTTPS callback URL and the same verification token in Meta's webhook settings. Subscribe to WhatsApp message events. The callback URL is shown in the API settings page after deployment.
5. Deploy the updated local Firestore rules with `npm run deploy:firebase:rules`, and Hosting with `npm run deploy:firebase:hosting`, only after approval. `firestore.rules` is deliberately gitignored because it contains the private family access allowlist. Preserve the resident dashboard rules when updating it.
6. Sign in as Manmohan to test the connection, send the built in `hello_world` test template, sync approved templates, record the recipient's consent, and inspect WhatsApp Records and webhook status updates. Enable integration only after this test succeeds. Production mode should be selected only after test completion and a production sender is configured.

## Existing WhatsApp Business app number

The application does not migrate, deregister, or alter the existing Business app number. That number can be connected only through Meta's supported Coexistence onboarding when the account is eligible. Keep test mode and the Meta test number until onboarding is complete. The separate sender number discussed earlier is also supported by replacing the secret with its production Phone Number ID, WABA ID and long lived system user token.

## Templates and consent

Business initiated sends use only Meta approved templates. The delivery automation expects an approved **Utility** template with three body variables in this order: client name, order ID and delivery date. Select this template in Message templates, then enable delivery automation. Clients need stored opt-in, source and date, plus separate delivery or marketing permission. A received `STOP`, `UNSUBSCRIBE` or `OPT OUT` message marks a matching client opted out. No historical WhatsApp Business app chat archive is imported.

Configured costs are estimates. Compare them with Meta billing for actual charges. Zero budgets mean unlimited, so set explicit daily and monthly limits before production use.
