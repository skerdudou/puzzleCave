// The owner of a player's ranking entries: the SHA-256 of the random ranking id the game sends.
// Only the hash is stored, so a leaked database gives nothing that renames or deletes entries.

/** A ranking id: 16 random bytes in base64url, 22 characters. */
export const RANKING_ID_RE = /^[A-Za-z0-9_-]{22}$/;

/** The hex SHA-256 of `id`, the `owner` of its entries. */
export async function ownerOf(id: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
