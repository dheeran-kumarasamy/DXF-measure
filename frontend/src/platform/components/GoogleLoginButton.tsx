import { memo, useCallback } from "react";
import { GoogleLogin } from "@react-oauth/google";
import type { CredentialResponse } from "@react-oauth/google";
import { handleGoogleOAuthCallback } from "../services/googleOAuth";
import type { GoogleOAuthResult } from "../services/googleOAuth";

interface GoogleLoginButtonProps {
  role: "architect" | "builder" | "dealer";
  onSuccess: (result: GoogleOAuthResult) => Promise<void>;
  onError: (error: string) => void;
  text?: "signin_with" | "signup_with" | "continue_with";
}

function GoogleLoginButton({
  role,
  onSuccess,
  onError,
  text = "continue_with",
}: GoogleLoginButtonProps) {
  const handleGoogleSuccess = useCallback(async (credentialResponse: CredentialResponse) => {
    try {
      if (!credentialResponse.credential) {
        onError("No credential received from Google");
        return;
      }

      const result = await handleGoogleOAuthCallback(credentialResponse.credential, role);
      await onSuccess(result);
    } catch (err: any) {
      onError(err.message || "Failed to authenticate with Google");
    }
  }, [onError, onSuccess, role]);

  return (
    <div style={{ marginBottom: "10px", display: "flex", justifyContent: "center" }}>
      <GoogleLogin
        onSuccess={handleGoogleSuccess}
        onError={() => onError("Failed to authenticate with Google")}
        size="large"
        width="332"
        text={text}
        shape="rectangular"
        theme="outline"
      />
    </div>
  );
}

export default memo(GoogleLoginButton);
