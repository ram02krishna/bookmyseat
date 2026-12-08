'use client';

import { GoogleLogin, GoogleOAuthProvider } from '@react-oauth/google';

const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;

// shows nothing when NEXT_PUBLIC_GOOGLE_CLIENT_ID is not set, so the app still works without Google
export function GoogleButton({
  text,
  onCredential,
  onError,
}: {
  text: 'signin_with' | 'signup_with';
  onCredential: (credential: string) => void;
  onError: () => void;
}) {
  if (!clientId) return null;

  return (
    <GoogleOAuthProvider clientId={clientId}>
      <div className="flex justify-center">
        <GoogleLogin
          text={text}
          theme="outline"
          shape="rectangular"
          size="large"
          onSuccess={(res) => (res.credential ? onCredential(res.credential) : onError())}
          onError={onError}
        />
      </div>
    </GoogleOAuthProvider>
  );
}
