// The app is local/single-user now: no accounts, no login. Pages still call useUserId() to build
// their paths, but it's a fixed identity.
export function useUserId() {
  return 'local'
}
