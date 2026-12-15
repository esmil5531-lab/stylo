import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { request } from '@/api/client';
import { ErrorAlert, Field, Modal } from '@/components/ui';
import { markPasswordReset } from '@/lib/session';

/** Same rules as the server (api/src/lib/password.ts); the server has the last word. */
const MIN = 8;

function localProblem(password: string, confirm: string): { password: string | null; confirm: string | null } {
  return {
    password: password.length < MIN ? `${MIN} أحرف على الأقل` : null,
    confirm: confirm !== password ? 'كلمتا المرور غير متطابقتين' : null,
  };
}

function PasswordFields({
  password,
  confirm,
  onPassword,
  onConfirm,
  submitted,
}: {
  password: string;
  confirm: string;
  onPassword: (v: string) => void;
  onConfirm: (v: string) => void;
  submitted: boolean;
}) {
  const p = localProblem(password, confirm);
  return (
    <>
      <Field
        label="كلمة المرور الجديدة"
        required
        error={submitted ? p.password : null}
        hint="8 أحرف على الأقل. لا تستخدم رقم هاتفك ولا كلمة سهلة مثل 12345678."
      >
        <input
          className="input"
          type="password"
          dir="ltr"
          autoComplete="new-password"
          value={password}
          onChange={(e) => onPassword(e.target.value)}
          autoFocus
        />
      </Field>
      <Field label="تأكيد كلمة المرور" required error={submitted ? p.confirm : null}>
        <input
          className="input"
          type="password"
          dir="ltr"
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => onConfirm(e.target.value)}
        />
      </Field>
    </>
  );
}

/**
 * Shown instead of the back office until the person has a password («كلمة مرور الطاقم», 0038):
 * after the first sign-in with a code, and after «نسيت كلمة المرور؟».
 */
export function PasswordSetupPage({
  reset,
  onSignOut,
  onDone,
}: {
  reset: boolean;
  onSignOut: () => void;
  onDone: () => void;
}) {
  const qc = useQueryClient();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const save = async () => {
    setSubmitted(true);
    const p = localProblem(password, confirm);
    if (p.password || p.confirm) return;
    setBusy(true);
    setError(null);
    try {
      await request('PUT', '/auth/password', { password });
      markPasswordReset(false);
      await qc.invalidateQueries({ queryKey: ['me'] });
      onDone();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-wrap">
      <div className="card login-card">
        <div className="login-brand">
          <img className="login-logo" src={`${import.meta.env.BASE_URL}brand/logo-primary.svg`} alt="STYLO — MORE THAN FASHION" />
        </div>
        <h1 className="card-title" style={{ textAlign: 'center' }}>
          {reset ? 'عيّن كلمة مرور جديدة' : 'عيّن كلمة المرور'}
        </h1>
        <p className="muted small" style={{ margin: 0 }}>
          {reset
            ? 'اختر كلمة مرور جديدة لحسابك. ستُسجَّل الأجهزة الأخرى خارج الحساب.'
            : 'من الآن تدخل برقم هاتفك وكلمة المرور مباشرة، دون انتظار رسالة رمز الدخول. اخترها مرة واحدة واحفظها.'}
        </p>
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <PasswordFields password={password} confirm={confirm} onPassword={setPassword} onConfirm={setConfirm} submitted={submitted} />
          <button className="btn btn-primary" disabled={busy}>
            حفظ كلمة المرور
          </button>
        </form>
        <ErrorAlert error={error} />
        <button type="button" className="btn btn-ghost btn-sm" onClick={onSignOut}>
          تسجيل الخروج
        </button>
      </div>
    </div>
  );
}

/** «تغيير كلمة المرور» from the top bar: the current password + the new one. */
export function ChangePasswordModal({ onClose }: { onClose: () => void }) {
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const save = async () => {
    setSubmitted(true);
    const p = localProblem(password, confirm);
    if (p.password || p.confirm || !current) return;
    setBusy(true);
    setError(null);
    try {
      await request('PUT', '/auth/password', { password, currentPassword: current });
      setDone(true);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="تغيير كلمة المرور"
      onClose={onClose}
      footer={
        done ? (
          <button className="btn btn-primary" onClick={onClose}>
            تم
          </button>
        ) : (
          <>
            <button className="btn btn-ghost" onClick={onClose}>
              إلغاء
            </button>
            <button className="btn btn-primary" disabled={busy} onClick={() => void save()}>
              حفظ كلمة المرور
            </button>
          </>
        )
      }
    >
      {done ? (
        <div className="alert alert-info">تم تغيير كلمة المرور، وسُجّلت الأجهزة الأخرى خارج الحساب.</div>
      ) : (
        <div className="stack">
          <Field label="كلمة المرور الحالية" required error={submitted && !current ? 'اكتب كلمة المرور الحالية' : null}>
            <input
              className="input"
              type="password"
              dir="ltr"
              autoComplete="current-password"
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
              autoFocus
            />
          </Field>
          <PasswordFields password={password} confirm={confirm} onPassword={setPassword} onConfirm={setConfirm} submitted={submitted} />
          <ErrorAlert error={error} />
        </div>
      )}
    </Modal>
  );
}
