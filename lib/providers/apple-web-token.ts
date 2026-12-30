import { SignJWT, importPKCS8 } from "jose";

const WEB_TOKEN_TTL_SECONDS = 60 * 60;

/**
 * Developer token for the Apple Music sign-in in the browser. Apple accepts it
 * only from our own site, and it lasts an hour. The server's own token has no
 * origin, because its requests don't send one.
 */
export async function createAppleWebToken(
  cfg: { teamId: string; keyId: string; privateKey: string },
  origin: string
): Promise<{ developerToken: string; expiresInSeconds: number }> {
  const key = await importPKCS8(cfg.privateKey.replace(/\\n/g, "\n"), "ES256");
  const developerToken = await new SignJWT({ origin: [origin] })
    .setProtectedHeader({ alg: "ES256", kid: cfg.keyId })
    .setIssuer(cfg.teamId)
    .setIssuedAt()
    .setExpirationTime(`${WEB_TOKEN_TTL_SECONDS}s`)
    .sign(key);
  return { developerToken, expiresInSeconds: WEB_TOKEN_TTL_SECONDS };
}
