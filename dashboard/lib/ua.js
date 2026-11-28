// Clasificación ligera de User-Agent (suficiente para desgloses de métricas;
// sin dependencias). El orden de los checks importa.
export function parseUA(ua = '') {
  const s = String(ua);

  let device = 'desktop';
  if (/iPad|Tablet|Nexus 7|Nexus 10|SM-T/i.test(s)) device = 'tablet';
  else if (/Mobi|iPhone|Android.+Mobile/i.test(s)) device = 'mobile';

  let os = null;
  if (/iPhone|iPad|iPod/i.test(s)) os = 'iOS';
  else if (/Android/i.test(s)) os = 'Android';
  else if (/Windows/i.test(s)) os = 'Windows';
  else if (/Macintosh|Mac OS X/i.test(s)) os = 'macOS';
  else if (/CrOS/i.test(s)) os = 'ChromeOS';
  else if (/Linux/i.test(s)) os = 'Linux';

  let browser = null;
  if (/HeadlessChrome/i.test(s)) browser = 'Chrome Headless';
  else if (/Instagram/i.test(s)) browser = 'Instagram';
  else if (/FBAN|FBAV|FB_IAB/i.test(s)) browser = 'Facebook';
  else if (/musical_ly|TikTok/i.test(s)) browser = 'TikTok';
  else if (/Edg\//i.test(s)) browser = 'Edge';
  else if (/OPR\/|Opera/i.test(s)) browser = 'Opera';
  else if (/SamsungBrowser/i.test(s)) browser = 'Samsung Internet';
  else if (/Firefox\/|FxiOS/i.test(s)) browser = 'Firefox';
  else if (/Chrome\/|CriOS/i.test(s)) browser = 'Chrome';
  else if (/Safari\//i.test(s)) browser = /Mobile/i.test(s) ? 'Mobile Safari' : 'Safari';

  return { device, os, browser };
}
