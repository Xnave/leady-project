/** Short-lived grant from the Facebook OAuth redirect. The temp token never reaches the browser. */
export const FACEBOOK_CONNECT_COOKIE = "zernio_fb_pages";

export type FacebookConnectGrant = {
  profileId: string;
  tempToken: string;
  userProfile: Record<string, unknown>;
};

export function encodeFacebookConnectGrant(grant: FacebookConnectGrant): string {
  return Buffer.from(JSON.stringify(grant), "utf8").toString("base64url");
}

export function decodeFacebookConnectGrant(value: string): FacebookConnectGrant | null {
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Partial<FacebookConnectGrant>;
    const profileId = typeof parsed.profileId === "string" ? parsed.profileId.trim() : "";
    const tempToken = typeof parsed.tempToken === "string" ? parsed.tempToken.trim() : "";
    if (!profileId || !tempToken) return null;
    const userProfile =
      parsed.userProfile && typeof parsed.userProfile === "object" && !Array.isArray(parsed.userProfile)
        ? parsed.userProfile
        : {};
    return { profileId, tempToken, userProfile };
  } catch {
    return null;
  }
}

/** Identity fields Zernio may append to the OAuth return URL. */
export function userProfileFromCallback(url: URL): Record<string, unknown> {
  const id = url.searchParams.get("userId") ?? url.searchParams.get("user_id") ?? "";
  const name = url.searchParams.get("userName") ?? url.searchParams.get("user_name") ?? "";
  const profile: Record<string, unknown> = {};
  if (id) profile.id = id;
  if (name) profile.name = name;
  return profile;
}
