# MediaHub

MediaHub saves Instagram Reels, YouTube Shorts, YouTube videos and TikTok links in a personal Firebase library. The supplied design is implemented in `public/index.html` and `public/css/style.css`. DM Sans and the platform icons are bundled locally.

## Try it locally

The local server uses **demo-mediahub** with the Firebase Auth and Firestore emulators. Create a test account in **Sign Up**, or choose **Continue with Google** and select a simulated identity in the emulator popup. Existing production accounts are available only when the app is configured for the existing Firebase project.

1. Install Node 22 or 24 and Java 21 or newer. This workspace also supports a portable Temurin 21 runtime under `.local/java/`.
2. Run `npm ci` from the project folder.
3. In one terminal run `npm run emulators`. Wait for Auth on port 9099 and Firestore on port 8080. The first start downloads the official emulator binary. A clean shutdown with Ctrl+C saves local emulator data in `.local/data`.
4. In a second terminal run `npm run dev`. Open [the local library](http://127.0.0.1:8888). Frontend files are served directly. Restart the server after editing backend modules.
5. Local login notifications use Nodemailer's in-memory stream transport. No SMTP credentials are needed for emulator testing.

## Open your existing account from VS Code

1. In the project root, open `.env`. If it does not exist, copy `.env.example` to `.env`.
2. In [the existing project's web app settings](https://console.firebase.google.com/project/mediahub-35e06/settings/general), copy the registered web app's `apiKey`, `authDomain` and `appId` into `FIREBASE_WEB_API_KEY`, `FIREBASE_AUTH_DOMAIN` and `FIREBASE_APP_ID`.
3. Set `GOOGLE_APPLICATION_CREDENTIALS` to the path of your existing project's service-account JSON, for example `.local/mediahub-service-account.json`. The service account needs Firestore data access and Firebase Auth user-read permission. Alternatively set both server-only credential fields from the template. Keep the key in a private location outside `public/`.
4. Run `npm.cmd run dev:live` in a VS Code terminal. Open [the live library](http://localhost:8889) and choose **Sign In** with your original email/password or **Continue with Google** with the same Google account. For Google popup sign-in, check that `localhost` is in the project's Authentication authorized domains. Complete any missing profile fields. The library reads the original UID's `users/{uid}/reels` documents in place.
5. To receive a notification in your mailbox on a new login, set the SMTP fields in `.env` and restart this command. SMTP is optional for opening your existing library.

This mode runs locally against the real Firebase project. Changes made in the app apply to that account. Starting the server does not deploy, change Firestore rules or migrate data. Before using the vault with live data, review the production rules as described below.

## Use the library

- **Add Video** detects the platform when you paste an HTTPS link. Choose a collection or create one, add a title and optionally a thumbnail URL. The app saves metadata in Firestore. TikTok short links are resolved to full video URLs when the service permits it.
- Select a card for the desktop player or mobile popup. Long YouTube videos use a landscape player. **Open on Instagram/YouTube/TikTok** opens the source if the publisher restricts embedding.
- **Manage collections** creates public or private collections and converts any existing public collection (including old videos) to private. Single-video locking is disabled; privacy is managed strictly at the category/collection level.
- **Private Vault** prompts for your current account password or Google reauthentication. A protected category automatically covers all existing and future saves to that category. Choose **Make Public** in the vault to return a collection and its videos to the library.
- The private view clears its records, player, search and editor on lock. Refresh, logout and five minutes of inactivity close the vault. Select **Lock vault and return to library** to leave earlier.

## Connect the existing Firebase project

1. Open Firebase Console and select **mediahub-35e06**. Under **Project settings → General → Your apps**, copy the existing web app's API key, auth domain and app ID. The variable names are in `.env.example`.
2. Under **Authentication → Sign-in method**, enable Email/Password and Google if needed. Choose Google's support email and add the eventual Netlify hostname under **Authentication → Settings → Authorized domains**. Existing users continue using their Firebase accounts.
3. Configure the variables from `.env.example` in the Netlify site's environment with **Functions** scope. Set `FIREBASE_CLIENT_EMAIL` and `FIREBASE_PRIVATE_KEY` from a service account for this project with the required Firestore data access and Firebase Auth user-read permission. The key accepts multiline PEM or literal escaped newlines. Keep service-account keys and SMTP passwords in the environment settings.
4. Enter the SMTP host, port, username, password and permitted sender. Port 465 uses implicit TLS. Other configured ports require STARTTLS. Leave `OWNER_NOTIFICATION_EMAIL` empty for user-only notifications, or supply the owner's email for a separate BCC. The client cannot specify recipients.
5. Review the existing production Firestore rules and any other apps using the database **before approving a rules change**. The included rules deny direct client access to the entire database. If the project serves other apps, preserve their required permissions while ensuring no overlapping rule grants access to MediaHub records, profiles, vault state or mail bookkeeping. The vault depends on this restriction in production.
6. After explicit approval for the production rules and site deployment, use Netlify's build command `npm run build`, publish directory `public` and functions directory `netlify/functions`. The repository includes these settings. Before inviting users, check live provider sign-in, mailbox delivery and representative publisher embeds using an authorized test account.

The browser reads a public configuration allowlist from `/api/config`. All profile, library and vault requests go through the authenticated `/api/*` Netlify Function. That function verifies Firebase ID tokens and revocation, derives the user ID from the token and uses Admin SDK access. The default local runner always selects the demo project. No migration or deployment runs during build or local development.

## Data and authorization

| Path | Purpose |
| --- | --- |
| `users/{uid}/reels/{videoId}` | Existing and new reel documents. Reads understand legacy URLs, IDs, descriptions and timestamps. Explicit edits merge known fields. |
| `users/{uid}/mediahubCategories/{hash}` | Category name and inherited protection. Locking a whole category updates one document. |
| `users/{uid}/mediahubAccount/profile` | Full name, age, contact number and authenticated email. Existing root profile fields are read when available. |
| `users/{uid}/mediahubSecurity/vault` | Single-use challenge or hashed vault capability, Firebase authentication time and server expiry. |
| `mediahubLoginEvents/{hash}` | Idempotent reservation and delivery status for a UID and Firebase authentication time. |
| `mediahubMailLimits/{hash}` | Per-address and per-source delivery quotas. |

Normal and private lists are computed from a transactionally consistent view of the owner's reels and category definitions. The normal response always excludes private rows and locked categories. A private request needs a random memory-only capability as well as a valid Firebase ID token. Opening the vault requires an authentication time strictly newer than the challenge's issuance second. Activity extends the server deadline. A new challenge invalidates the previous vault session.

Explicit signup and login completions request one security email. Refresh, token rotation, profile completion and vault reauthentication do not trigger notifications. Concurrent requests share a delivery reservation. An ambiguous SMTP result is recorded for review because resending could duplicate a delivered email.

## Run the checks

| Command | Coverage |
| --- | --- |
| `npm test` | Platform detection, TikTok share links, embeds, profile validation, legacy reads, search and vault expiry. |
| `npm run test:integration` | Real local Firebase Auth and Firestore, CRUD, old collections, account isolation, reauthentication, Firestore rules and notification idempotency. Start the emulators first. |
| `npm run test:ui` | Chromium desktop and mobile workflows, popup sign-in, profile completion, preview sizing, refresh and inactivity. Start the emulators and local server first. Set `CHROME_PATH` if a browser is installed outside the usual locations. |
| `npm run build` | Bundle the Firebase browser SDK, icon assets and font under `public/assets/`. |

The browser suite checks constructed player URLs and layout using isolated media requests. Live streaming, external Google consent and actual SMTP delivery need provider access. Screenshots from browser tests are kept under the ignored `.local/previews/` directory.

Firebase documents the emulator's local identity flow and ID-token verification. [Auth Emulator](https://firebase.google.com/docs/emulator-suite/connect_auth) · [Verify ID tokens](https://firebase.google.com/docs/auth/admin/verify-id-tokens)
