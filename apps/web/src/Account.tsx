import { type ChangeEvent, type FormEvent, useEffect, useRef, useState } from 'react';
import { type Announce, MATCH, setAnnounce, settings } from './match.ts';
import { known, request, type RequestFailed, session, signIn, signOut, signUp } from './session.ts';
import { useStore } from './store.ts';

function useDialog(open: boolean) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open && !ref.current?.open) ref.current?.showModal();
    if (!open) ref.current?.close();
  }, [open]);
  return ref;
}

export function AccountButton() {
  const user = useStore(session, (s) => s.user);
  const announce = useStore(settings, (s) => s.announce);
  const [open, setOpen] = useState(false);
  const dialog = useDialog(open);
  return (
    <>
      <button className="plain" onClick={() => setOpen(true)}>{user ? user.name : 'Account'}</button>
      <dialog ref={dialog} onClose={() => setOpen(false)} aria-labelledby="account-title">
        <div className="dialog-head"><h2 id="account-title">{user ? user.name : 'Account'}</h2><button className="plain" onClick={() => setOpen(false)}>Close</button></div>
        {user ? <p className="quiet">{user.email}</p> : <p>You can watch without an account. To predict, chat and ask, create one: it is free.</p>}
        <label htmlFor="announce">Screen reader updates</label>
        <select id="announce" value={announce} onChange={(e) => setAnnounce(e.target.value as Announce)}>
          <option value="all">Every ball</option><option value="key">Wickets, boundaries and ends of overs</option><option value="off">None</option>
        </select>
        {user?.role === 'admin' && <Admin />}
        {user
          ? <button className="wide" onClick={() => { signOut(); setOpen(false); }}>Sign out</button>
          : <button className="main wide" onClick={() => { setOpen(false); session.set({ asking: { reason: 'You need a free account to predict, chat and ask.' } }); }}>Create an account or sign in</button>}
      </dialog>
    </>
  );
}

function Admin() {
  const [said, setSaid] = useState('');
  const bowl = async (scenario: string) => {
    try {
      const { lastSeq } = await request<{ lastSeq: number }>('POST', `/matches/${MATCH}/simulate`, { scenario });
      setSaid(`Bowled ball ${lastSeq}.`);
    } catch (error) {
      setSaid((error as Error).message);
    }
  };
  return (
    <fieldset>
      <legend>Bowl the next ball now</legend>
      {[['dot', 'Dot'], ['four', 'Four'], ['six', 'Six'], ['wicket', 'Wicket'], ['wide', 'Wide'], ['noball', 'No-ball']].map(([id, name]) => (
        <button key={id} onClick={() => void bowl(id!)}>{name}</button>
      ))}
      <p role="status" className="quiet">{said}</p>
    </fieldset>
  );
}

function whatIsWrong({ name, value }: HTMLInputElement) {
  if (!value) return { name: 'Enter a name.', email: 'Enter your email.', password: 'Enter a password.' }[name] ?? 'Fill this in.';
  return name === 'email' ? 'Enter a full email address, like name@example.com.' : 'Use at least 8 characters.';
}

/** Opens when something needs an account, and then goes on with it. */
export function SignIn() {
  const asking = useStore(session, (s) => s.asking);
  const [mode, setMode] = useState<'in' | 'up'>('up');
  const [email, setEmail] = useState(''); // kept when changing between the two forms
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ message: string; fields: Record<string, string> }>({ message: '', fields: {} });
  const dialog = useDialog(asking !== null);
  const open = asking !== null;
  useEffect(() => {
    if (open) change(known() ? 'in' : 'up');
  }, [open]);
  const change = (next: 'in' | 'up') => {
    setMode(next);
    setProblem({ message: '', fields: {} });
  };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Said beside the field and kept there: a browser's own hint is brief and easy to miss.
    const wrong = [...event.currentTarget.querySelectorAll('input')].filter((input) => !input.checkValidity());
    if (wrong.length) {
      setProblem({ message: '', fields: Object.fromEntries(wrong.map((input) => [input.name, whatIsWrong(input)])) });
      wrong[0]!.focus();
      return;
    }
    const form = new FormData(event.currentTarget);
    const value = (name: string) => String(form.get(name) ?? '');
    setBusy(true);
    setProblem({ message: '', fields: {} });
    try {
      if (mode === 'in') await signIn(value('email'), value('password'));
      else await signUp(value('name'), value('email'), value('password'));
    } catch (error) {
      const { code, message, fields } = error as RequestFailed;
      const said = Object.fromEntries(Object.entries(fields).map(([name, text]) => [name, `Check this: ${text}`]));
      setProblem({ message: code === 'INVALID_CREDENTIALS' ? `${message} If you have no account here yet, create one below.` : message, fields: said });
    } finally {
      setBusy(false);
    }
  }
  const field = (name: string, label: string, props: object) => (
    <p className="field">
      <label htmlFor={`account-${name}`}>{label}</label>
      <input id={`account-${name}`} name={name} required aria-invalid={Boolean(problem.fields[name])} aria-describedby={`account-${name}-problem`} {...props} />
      <span id={`account-${name}-problem`} className="problem">{problem.fields[name]}</span>
    </p>
  );
  return (
    <dialog ref={dialog} onClose={() => session.set({ asking: null })} aria-labelledby="sign-in-title">
      <div className="dialog-head">
        <h2 id="sign-in-title">{mode === 'in' ? 'Sign in' : 'Create an account'}</h2>
        <button className="plain" onClick={() => dialog.current?.close()}>Close</button>
      </div>
      <p>{asking?.reason}</p>
      <form onSubmit={(e) => void submit(e)} key={mode} noValidate>
        {mode === 'up' && field('name', 'Name shown to other fans', { maxLength: 50, autoComplete: 'nickname' })}
        {field('email', 'Email', { type: 'email', autoComplete: 'email', value: email, onChange: (e: ChangeEvent<HTMLInputElement>) => setEmail(e.target.value) })}
        {field('password', mode === 'up' ? 'Password, at least 8 characters' : 'Password', { type: 'password', minLength: mode === 'up' ? 8 : 1, autoComplete: mode === 'up' ? 'new-password' : 'current-password' })}
        <p className="problem" role="alert">{problem.message}</p>
        <button className="main wide" disabled={busy}>{busy ? 'One moment' : mode === 'in' ? 'Sign in' : 'Create account'}</button>
      </form>
      <button className="plain wide" onClick={() => change(mode === 'in' ? 'up' : 'in')}>{mode === 'in' ? 'New here? Create an account' : 'I already have an account'}</button>
    </dialog>
  );
}
