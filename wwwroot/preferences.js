try {
  const root=document.documentElement,saved=localStorage.theme;
  root.classList.toggle('dark',saved ? saved==='dark' : matchMedia('(prefers-color-scheme: dark)').matches);
  root.classList.toggle('still',localStorage.motion ? localStorage.motion==='off' : matchMedia('(prefers-reduced-motion: reduce)').matches);
} catch { document.documentElement.classList.add('still') }
