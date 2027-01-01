// Signing in with Google. Google asks the person, and then tells us who they are.
import { Problem } from "./accounts.js";

const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET } = process.env;
if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET) {
  console.error("To let people sign in, I need GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in brain/.env. The file .env.example says where to get them.");
  process.exit(1);
}

// Step 1: the page where you pick your Google account. Google then sends you `back` to the extension with a code.
// `proof` is the fingerprint of a secret that only your browser knows, so the code is no use to anyone else.
export function whereToSignIn(back, proof) {
  return `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID,
    redirect_uri: back,
    response_type: "code",
    scope: "openid email",
    prompt: "select_account",
    code_challenge: proof,
    code_challenge_method: "S256",
  })}`;
}

// Step 2: trade that code for who you are.
export async function whoSignedIn(back, code, secret) {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      client_id: GOOGLE_CLIENT_ID,
      client_secret: GOOGLE_CLIENT_SECRET,
      redirect_uri: back,
      grant_type: "authorization_code",
      code,
      code_verifier: secret,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  const answer = await response.json();
  if (!response.ok) {
    console.error(`Google said no to a sign-in: ${answer.error} ${answer.error_description ?? ""}`);
    throw new Problem("Google didn't let you in. Try again.");
  }
  // This came straight from Google, so there's no need to check the signature on it.
  const { sub, email } = JSON.parse(Buffer.from(answer.id_token.split(".")[1], "base64url"));
  return { googleId: sub, email };
}
