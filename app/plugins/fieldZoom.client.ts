// An iPhone zooms the page in when a field under 16px takes focus, and doesn't zoom it back
// out. A row's second line is fields at 15px. `maximum-scale=1` stops that zoom there, and
// only that one: iOS lets a person pinch past it. Android takes it as a ban on pinching, so
// it is written for iOS alone (an iPad says it's a Mac; its touch points tell them apart).
// Through useHead, because the tag is the head manager's: one written straight onto it is put
// back to nuxt.config's a moment later.
export default defineNuxtPlugin(() => {
  const ua = navigator.userAgent;
  if (!/iPhone|iPod|iPad/.test(ua) && !(/Mac/.test(ua) && navigator.maxTouchPoints > 1)) return;
  const content = document.querySelector<HTMLMetaElement>('meta[name="viewport"]')?.content;
  if (content) useHead({ meta: [{ name: "viewport", content: `${content}, maximum-scale=1` }] });
});
