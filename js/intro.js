(() => {
  const intro = document.getElementById("intro");
  if (!intro) return;
  // Plays once per visit. Add ?intro=1 to the address to see it again.
  let seen = false;
  try { seen = sessionStorage.getItem("cwg-intro") === "1"; } catch {}
  if (seen && !/[?&]intro\b/.test(location.search)) { intro.remove(); return; }
  try { sessionStorage.setItem("cwg-intro", "1"); } catch {}

  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let timer = setTimeout(finish, reduced ? 3000 : 6800);
  function finish() { clearTimeout(timer); intro.remove(); }
  intro.classList.add("run", "leaving");
  document.getElementById("intro-skip").addEventListener("click", finish);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") finish(); });
})();
