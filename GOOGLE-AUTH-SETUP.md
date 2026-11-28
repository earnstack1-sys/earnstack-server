# Google sign-in setup

Google sign-in uses the existing Express authentication service. The server completes Google's authorization-code exchange, validates the ID token and issues EarnStack's existing refresh-cookie/session pair. The browser and mobile app never receive Google's client secret or Google access/ID tokens.

## Server environment

Set these values in the server environment (not in `client/.env` or `earnapp/.env`):

```env
GOOGLE_CLIENT_ID=your-web-oauth-client-id
GOOGLE_CLIENT_SECRET=your-web-oauth-client-secret
GOOGLE_CALLBACK_URL=https://www.earnstack.ng/api/v1/auth/google/callback
```

For local development, use the matching local callback:

```env
GOOGLE_CALLBACK_URL=http://localhost:3000/api/v1/auth/google/callback
```

The callback value must exactly match the Google Cloud Console authorized redirect URI. Set it to the **public web app origin** with the callback path, not the private/API host. The web app's existing `/api/v1/*` rewrite forwards that callback to Express. This keeps the OAuth state cookie on the same browser origin. Production must use HTTPS. `CLIENT_APP_URL` must be the public web app origin.

## Google Cloud Console

1. Create or select a Google Cloud project and configure the OAuth consent screen with EarnStack's product name, support contact and verified product domain.
2. Create an OAuth client ID with application type **Web application**.
3. Add the production web origin (for example `https://www.earnstack.ng`) under **Authorized JavaScript origins**. Add `http://localhost:3000` for local development.
4. Add the exact web-proxied callback URL under **Authorized redirect URIs**. Add `http://localhost:3000/api/v1/auth/google/callback` while developing.
5. Copy the client ID and secret into the server environment above, then restart/redeploy the server.
6. Publish the consent screen for public users, or add tester accounts while the consent screen is in testing mode.

The mobile app does not need a separate Google client secret or a Google-registered custom-scheme redirect. It opens the same server-started authorization flow and returns to the app using its `earnstack` scheme (or Expo Go's local development URL). The server remains the OAuth redirect URI and performs the token exchange.

## Behavior and account linking

- New verified Google users are created in the existing `User` collection with the normal `BUSINESS_ADMIN` role and continue to business onboarding.
- An existing email/password account is never auto-linked by email. The user signs in with the existing method and links Google from account settings. Linking requires the verified Google email to match the signed-in EarnStack account.
- Google subject IDs are uniquely indexed. Existing documents are unaffected; the sparse index excludes users without a Google subject.
- Google authorization state, PKCE verifier and nonce are short-lived server records. The callback returns a single-use EarnStack handoff ticket, which expires after two minutes.

## Endpoints

- `GET /api/v1/auth/google/start?client=web` starts web sign-in.
- `GET /api/v1/auth/google/start?client=mobile&returnTo=...` starts mobile sign-in; the return URL is restricted to EarnStack's app scheme or Expo Go's local development callback.
- `GET /api/v1/auth/google/callback` is the Google Cloud Console callback.
- `POST /api/v1/auth/google/exchange` exchanges a one-use handoff ticket for an EarnStack session.
- `POST /api/v1/auth/google/link/start` starts account linking for an authenticated user.
