// The boot screen is plain HTML in index.html, so it is visible before any JavaScript has
// loaded. Fade it out and remove it; calling this again does nothing.
export function hideBootScreen() {
  const boot = document.getElementById('boot')
  if (!boot || boot.classList.contains('done')) return
  boot.classList.add('done')
  setTimeout(() => boot.remove(), 300)
}
