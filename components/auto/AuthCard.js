// Shared frame for the sign-in and password pages.
export default function AuthCard({ title, children }) {
  return (
    <div className="ba ba-auth">
      <div className="ba-auth-art">
        <div className="ba-logo" style={{ padding: 0 }}><svg width="28" height="28" viewBox="0 0 28 28"><rect width="28" height="28" rx="8" fill="#fff" /><path d="M7 19a7 7 0 0 1 14 0" stroke="#0055FF" strokeWidth="3" fill="none" strokeLinecap="round" /><path d="M14 19l4-5" stroke="#0b0b10" strokeWidth="2.4" strokeLinecap="round" /></svg><span>Bitsy Dashboard</span></div>
        <svg viewBox="0 0 520 260" aria-hidden="true" style={{ width: '100%', maxWidth: 480 }}><g fill="none" stroke="#fff" strokeLinecap="round"><path d="M60 230a200 200 0 0 1 400 0" strokeWidth="22" opacity=".25" /><path d="M60 230a200 200 0 0 1 330-152" strokeWidth="22" /><path d="M260 230l118-128" strokeWidth="10" /></g><circle cx="260" cy="230" r="18" fill="#fff" /></svg>
        <div><h1>Every vehicle lookup, in one place.</h1><p style={{ marginTop: 10 }}>Bitsy Auto usage, customers, brands and errors. Sales and Bridge join here next.</p></div>
      </div>
      <div className="ba-auth-box"><h2 style={{ fontSize: 26 }}>{title}</h2>{children}</div>
    </div>
  )
}
