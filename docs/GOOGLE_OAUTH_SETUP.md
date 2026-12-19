# Google OAuth Setup Guide for Protocall

Protocall uses Google Identity Services (`@react-oauth/google` on the frontend and `google-auth-library` on the backend) for secure Google Sign-In, Sign-Up, and account linking.

## 1. Create Google OAuth Credentials
1. Open [Google Cloud Console](https://console.cloud.google.com/) and select or create a project.
2. Navigate to **APIs & Services > OAuth consent screen** and configure the External (or Internal) consent screen with your app name, support email, and authorized domain.
3. Navigate to **APIs & Services > Credentials > Create Credentials > OAuth client ID**.
4. Choose **Web application** as the application type.
5. Under **Authorized JavaScript origins**, add:
   - `http://localhost:5173` (local development)
   - `https://your-production-domain.com` (production)
6. Under **Authorized redirect URIs**, add:
   - `http://localhost:5173`
   - `https://your-production-domain.com`
7. Click **Create** and copy the **Client ID** and **Client Secret**.

## 2. Configure Environment Variables
Never commit real credentials to version control.

### Frontend (`.env`)
```env
VITE_GOOGLE_CLIENT_ID=your-google-client-id.apps.googleusercontent.com
```

### Backend (`backend/.env`)
```env
GOOGLE_CLIENT_ID=your-google-client-id.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=your-google-client-secret
```

> **Important:** `VITE_GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_ID` must match the exact same OAuth Web Client ID, otherwise ID token audience verification will reject the login.

## 3. Account Linking & Security Behavior
- **New Google users:** Automatically creates a verified user account, assigns the default `user` role, provisions the Free (or active Lifetime Campaign) subscription, and signs the user in.
- **Existing users:** Automatically links Gmail / matching Google Workspace accounts on sign-in, or allows authenticated linking via `POST /api/auth/google/link`.
- **Staff / Advisor protection:** Admin, Super Admin, Sub-Admin, Advisor, and Portfolio Manager accounts are blocked from unauthenticated auto-linking and must link explicitly while signed in.
