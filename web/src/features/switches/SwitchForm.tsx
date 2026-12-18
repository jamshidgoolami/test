import { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, XCircle } from 'lucide-react';
import { Field, Modal } from '../../components/ui';
import { api } from '../../lib/api';
import { useToast } from '../../lib/store';
import type { SwitchDiagnoseResult, SwitchFamily, SwitchInput, SwitchSummary } from '../../lib/types';
import { faDigits } from '../../lib/format';

const FAMILIES: { value: SwitchFamily; label: string }[] = [
  { value: 'cbs350', label: 'Cisco CBS350' },
  { value: 'catalyst9200', label: 'Cisco Catalyst 9200' },
  { value: 'generic', label: 'سوییچ عمومی' },
];

const AUTH_PROTOS = ['sha256', 'sha', 'sha512', 'md5'];
const PRIV_PROTOS = ['aes256', 'aes', 'des'];

type FormState = {
  name: string;
  host: string;
  family: SwitchFamily;
  model: string;
  location: string;
  role: string;
  mgmtVlan: string;
  snmpUser: string;
  authProto: string;
  authKey: string;
  privProto: string;
  privKey: string;
  pollIntervalSec: string;
  timeoutMs: string;
  retries: string;
};

function emptyForm(): FormState {
  return {
    name: '',
    host: '',
    family: 'cbs350',
    model: '',
    location: '',
    role: '',
    mgmtVlan: '99',
    snmpUser: 'netwatch-ro',
    authProto: 'sha256',
    authKey: '',
    privProto: 'aes256',
    privKey: '',
    pollIntervalSec: '60',
    timeoutMs: '1500',
    retries: '1',
  };
}

function toBody(form: FormState): Partial<SwitchInput> {
  return {
    name: form.name.trim(),
    host: form.host.trim(),
    family: form.family,
    model: form.model.trim(),
    location: form.location.trim(),
    role: form.role.trim(),
    mgmtVlan: form.mgmtVlan ? Number(form.mgmtVlan) : null,
    snmpUser: form.snmpUser.trim(),
    authProto: form.authProto,
    privProto: form.privProto,
    authKey: form.authKey,
    privKey: form.privKey,
    pollIntervalSec: Number(form.pollIntervalSec) || 60,
    timeoutMs: Number(form.timeoutMs) || 1500,
    retries: Number(form.retries) || 0,
  };
}

export function SwitchForm({
  open,
  onClose,
  onSaved,
  initial = null,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: (sw: SwitchSummary) => void;
  initial?: SwitchSummary | null;
}) {
  const [form, setForm] = useState<FormState>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState('');
  const [test, setTest] = useState<SwitchDiagnoseResult | null>(null);
  const toast = useToast();

  useEffect(() => {
    if (!open) return;
    setError('');
    setTest(null);
    setForm(
      initial
        ? {
            ...emptyForm(),
            name: initial.name,
            host: initial.ip,
            family: initial.family,
            model: initial.model,
            location: initial.location,
            role: initial.role,
            mgmtVlan: initial.mgmtVlan ? String(initial.mgmtVlan) : '',
          }
        : emptyForm()
    );
  }, [open, initial]);

  const set = (key: keyof FormState, value: string) => setForm((f) => ({ ...f, [key]: value }));

  const runTest = async () => {
    setError('');
    setTesting(true);
    setTest(null);
    try {
      const result = await api.testSwitch(toBody(form));
      setTest(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'تست اتصال انجام نشد.');
    } finally {
      setTesting(false);
    }
  };

  const save = async () => {
    setError('');
    setSaving(true);
    try {
      const body = toBody(form);
      const saved = initial ? await api.updateSwitch(initial.id, body) : await api.createSwitch(body as SwitchInput);
      toast.push(initial ? 'سوییچ ویرایش شد.' : 'سوییچ ثبت شد.', 'success');
      onSaved(saved);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'ذخیرهٔ سوییچ انجام نشد.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={initial ? `ویرایش ${initial.name}` : 'افزودن سوییچ'}
      subtitle="فقط SNMPv3 با سطح امنیتی authPriv پشتیبانی می‌شود؛ این ماژول هیچ نوشتنی روی سوییچ انجام نمی‌دهد."
      footer={
        <>
          <button type="button" className="btn-ghost" onClick={onClose} disabled={saving}>
            انصراف
          </button>
          <button type="button" className="btn-ghost" onClick={runTest} disabled={testing || saving || !form.host}>
            {testing ? <Loader2 size={15} className="animate-spin" /> : null}
            تست اتصال
          </button>
          <button type="button" className="btn-primary" onClick={save} disabled={saving || !form.name || !form.host}>
            {saving ? <Loader2 size={15} className="animate-spin" /> : null}
            {initial ? 'ذخیرهٔ تغییرات' : 'ثبت سوییچ'}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="نام سوییچ" required>
            <input className="field" value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="CORE-SW-01" />
          </Field>
          <Field label="آدرس مدیریت (IP)" required hint="همین IP در فهرست تجهیزات برای پینگ استفاده می‌شود.">
            <input
              className="field num"
              dir="ltr"
              value={form.host}
              onChange={(e) => set('host', e.target.value)}
              placeholder="192.168.10.11"
            />
          </Field>
          <Field label="خانواده">
            <select className="field" value={form.family} onChange={(e) => set('family', e.target.value)}>
              {FAMILIES.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="مدل">
            <input className="field" dir="ltr" value={form.model} onChange={(e) => set('model', e.target.value)} placeholder="CBS350-24P-4G" />
          </Field>
          <Field label="محل نصب">
            <input className="field" value={form.location} onChange={(e) => set('location', e.target.value)} placeholder="اتاق سرور — رک A" />
          </Field>
          <Field label="نقش">
            <input className="field" value={form.role} onChange={(e) => set('role', e.target.value)} placeholder="دسترسی" />
          </Field>
          <Field label="VLAN مدیریت">
            <input
              className="field num"
              dir="ltr"
              type="number"
              min={1}
              max={4094}
              value={form.mgmtVlan}
              onChange={(e) => set('mgmtVlan', e.target.value)}
            />
          </Field>
          <Field label="تناوب پول (ثانیه)">
            <input
              className="field num"
              dir="ltr"
              type="number"
              min={30}
              max={300}
              value={form.pollIntervalSec}
              onChange={(e) => set('pollIntervalSec', e.target.value)}
            />
          </Field>
        </div>

        <div className="rounded-soft border border-ink-200/70 bg-ink-50/50 p-3">
          <p className="mb-2 text-[11.5px] font-medium text-ink-600">اعتبارنامهٔ SNMPv3</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="کاربر" required>
              <input className="field" dir="ltr" value={form.snmpUser} onChange={(e) => set('snmpUser', e.target.value)} />
            </Field>
            <Field label="پروتکل احراز">
              <select className="field" value={form.authProto} onChange={(e) => set('authProto', e.target.value)}>
                {AUTH_PROTOS.map((p) => (
                  <option key={p} value={p}>
                    {p.toUpperCase()}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="کلید احراز" required={!initial} hint="حداقل ۸ نویسه؛ ذخیره‌شده با AES-256-GCM.">
              <input
                className="field"
                dir="ltr"
                type="password"
                autoComplete="new-password"
                value={form.authKey}
                onChange={(e) => set('authKey', e.target.value)}
                placeholder={initial ? 'بدون تغییر' : ''}
              />
            </Field>
            <Field label="پروتکل رمزنگاری">
              <select className="field" value={form.privProto} onChange={(e) => set('privProto', e.target.value)}>
                {PRIV_PROTOS.map((p) => (
                  <option key={p} value={p}>
                    {p.toUpperCase()}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="کلید رمزنگاری" required={!initial}>
              <input
                className="field"
                dir="ltr"
                type="password"
                autoComplete="new-password"
                value={form.privKey}
                onChange={(e) => set('privKey', e.target.value)}
                placeholder={initial ? 'بدون تغییر' : ''}
              />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="مهلت (ms)">
                <input
                  className="field num"
                  dir="ltr"
                  type="number"
                  min={500}
                  max={30000}
                  value={form.timeoutMs}
                  onChange={(e) => set('timeoutMs', e.target.value)}
                />
              </Field>
              <Field label="تلاش مجدد">
                <input
                  className="field num"
                  dir="ltr"
                  type="number"
                  min={0}
                  max={5}
                  value={form.retries}
                  onChange={(e) => set('retries', e.target.value)}
                />
              </Field>
            </div>
          </div>
          <p className="mt-2 text-[10.5px] leading-relaxed text-ink-400">
            VLAN مدیریت باید جدا باشد و ACL روی سوییچ فقط UDP/161 را از IP این سرور مجاز کند. کلیدها در پاسخ API بازگردانده
            نمی‌شوند.
          </p>
        </div>

        {error ? (
          <div className="flex items-start gap-2 rounded-soft border border-red-200 bg-red-50 px-3 py-2 text-[11.5px] text-danger">
            <XCircle size={14} className="mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        ) : null}

        {test ? (
          <div className="rounded-soft border border-ink-200 bg-surface p-3">
            <p className={`mb-2 text-[11.5px] font-medium ${test.ok ? 'text-emerald-700' : 'text-danger'}`}>
              {test.ok ? 'اتصال کامل برقرار است' : 'اتصال برقرار نشد'} · {faDigits(test.durationMs)}ms
            </p>
            <ol className="space-y-1.5">
              {test.steps.map((step) => (
                <li key={step.step} className="flex items-start gap-2 text-[11px]">
                  {step.ok ? (
                    <CheckCircle2 size={13} className="mt-0.5 shrink-0 text-emerald-600" />
                  ) : (
                    <XCircle size={13} className="mt-0.5 shrink-0 text-danger" />
                  )}
                  <span className="w-20 shrink-0 font-medium text-ink-600" dir="ltr">
                    {step.step}
                  </span>
                  <span className="text-ink-500">{step.detail}</span>
                  <span className="num ms-auto text-ink-400">{faDigits(step.ms)}ms</span>
                </li>
              ))}
            </ol>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
