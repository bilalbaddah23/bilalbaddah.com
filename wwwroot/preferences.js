try {
  const root=document.documentElement;
  root.classList.toggle('dark',localStorage.theme==='dark');
  root.classList.toggle('still',localStorage.motion ? localStorage.motion==='off' : matchMedia('(prefers-reduced-motion: reduce)').matches);
} catch { document.documentElement.classList.add('still') }
