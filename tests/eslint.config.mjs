const globals = `App qrcode JsBarcode window document console fetch indexedDB caches navigator location
  history BroadcastChannel crypto Intl URL URLSearchParams MutationObserver ResizeObserver FormData FileReader
  Blob performance localStorage sessionStorage setTimeout clearTimeout setInterval clearInterval requestAnimationFrame
  cancelAnimationFrame matchMedia innerWidth innerHeight alert confirm prompt Image Event CustomEvent Node HTMLElement
  Headers AbortController TextEncoder TextDecoder atob btoa DOMParser self Response Request Notification Worker File
  Audio XMLHttpRequest Option devicePixelRatio getComputedStyle DOMException HTMLInputElement CSS structuredClone
  screen queueMicrotask DecompressionStream KeyboardEvent getSelection NodeFilter`;

export default [{
  languageOptions: {globals: Object.fromEntries(globals.split(/\s+/).map(key=>[key,"readonly"]))},
  rules: {
    eqeqeq:["error","always",{null:"ignore"}],
    "no-unused-vars":"warn",
    "no-undef":"error",
    "no-unreachable":"error",
    "no-dupe-keys":"error",
    "no-constant-binary-expression":"error",
    "no-func-assign":"error",
    "no-dupe-args":"error",
    "no-self-assign":"error",
    "no-unsafe-finally":"error",
    "no-unexpected-multiline":"error",
    "no-cond-assign":"error",
    "no-duplicate-case":"error",
    "valid-typeof":"error",
    "no-async-promise-executor":"error",
    "no-unreachable-loop":"error",
    "no-empty-pattern":"error",
    "no-unsafe-negation":"error",
    "no-constant-condition":"error"
  }
}];
