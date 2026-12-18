// Kashi — configuration du site.
//
// spotifyClientId : le Client ID de ton app Spotify (developer.spotify.com/dashboard).
// Facultatif : s'il est vide, le site le demande à la première visite et le garde dans le navigateur.
// Le renseigner ici évite de le recopier sur chaque appareil. Ce n'est pas un secret :
// la connexion utilise PKCE, sans « Client Secret » (ne le mets jamais ici).
export const CONFIG = Object.freeze({
  spotifyClientId: '',
});
