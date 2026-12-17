import { Html, Head, Main, NextScript } from 'next/document'

// Applies the saved light/dark choice before the page is drawn, so there is no white flash.
const themeScript = `(function(){try{var m=localStorage.getItem('bitsy.theme')||'system';var d=m==='dark'||(m==='system'&&window.matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.dataset.theme=d?'dark':'light'}catch(e){document.documentElement.dataset.theme='light'}})()`

export default function Document() {
  return (
    <Html lang="en">
      <Head><script dangerouslySetInnerHTML={{ __html: themeScript }} /></Head>
      <body><Main /><NextScript /></body>
    </Html>
  )
}
