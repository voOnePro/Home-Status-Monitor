export default function Login({ searchParams }: { searchParams: { error?: string } }) {
  return (
    <main className="login">
      <form method="post" action="/api/login" className="login-card">
        <h1>Home Status</h1>
        <label htmlFor="password">Пароль</label>
        <input id="password" name="password" type="password" autoComplete="current-password" required autoFocus />
        {searchParams.error ? <p className="login-error">Неправильний пароль</p> : null}
        <button type="submit">Увійти</button>
      </form>
    </main>
  );
}
