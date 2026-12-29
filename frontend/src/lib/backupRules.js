// The parts of the Drive backup that need no phone and no internet, so they can be tested on their own.

const KEEP = 10

// The backups that may be deleted, from a list with the newest first. One that is bigger than the newest always
// stays, because it holds more than the phone does now. That happens after a fresh start on a new phone.
export const staleBackups = (files) => files.slice(KEEP).filter(f => Number(f.size) <= Number(files[0].size))

// What to tell the user when something with Google went wrong.
export function messageFor(error) {
  const text = error.message
  // On the phone, a request that got no answer fails with the name of a Java exception as its code.
  if (error instanceof TypeError || /Exception$/.test(error.code)) return "Couldn't reach Google. Check your connection and try again."
  if (['popup_closed', 'access_denied'].includes(text)) return 'The sign-in was not finished.'
  if (text === 'popup_failed_to_open') return 'The browser blocked the sign-in window. Try again.'
  if (text.includes('storageQuotaExceeded')) return 'Your Google storage is full. Make some room there and try again.'
  if (/^(Token request failed:|Drive API) (429|5)/.test(text)) return 'Google has a problem right now. Try again in a few minutes.'
  if (/^(Token request failed: 4|Drive API 401)/.test(text)) return 'Google signed you out. Try again to sign in.'
  if (text.startsWith('Drive API')) return 'Google Drive refused this. Try again later.'
  return text
}
