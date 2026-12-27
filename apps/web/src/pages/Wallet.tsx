import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { DEMO_PROMO } from '@/api/demo';
import { dateTimeLabel, dayLabel, naira, parseNaira, watInstant } from '@/lib/format';
import { entryLabel } from '@/lib/wallet';
import { api, demo, live, useConfig } from '@/state/session';
import { useAction } from '@/state/useAction';
import { Button, Card, Dialog, Empty, Field, Line, Loaded, Notice, Problem, useTitle } from '@/ui/kit';
import { DemoCheckout } from '@/ui/parts';

export const useWallet = (on = true) => useQuery({ queryKey: ['wallet'], queryFn: api.wallet, enabled: on, ...live(60000) });

export function WalletPage() {
  useTitle('Wallet');
  const config = useConfig();
  const q = useWallet();
  const [open, setOpen] = useState<'code' | 'top-up' | null>(null);
  const close = () => setOpen(null);
  return (
    <div className="in band narrow"><h1>Wallet</h1><Loaded q={q}>{(w) => <div className="stack">
      <Card><p className="muted">To spend on rides</p><div className="price big"><b>{naira(w.balanceKobo + w.creditKobo)}</b></div>
        <div className="lines"><Line label="Your money" value={naira(w.balanceKobo)} /><Line label="Free credit" value={naira(w.creditKobo)} /></div>
        <div className="row">{config.data?.walletTopUpsEnabled && w.status === 'active' ? <Button onClick={() => setOpen('top-up')}>Add money</Button> : null}<Button kind="plain" onClick={() => setOpen('code')}>Enter a promotion code</Button></div>
        <p className="muted">Free credit is spent first. Wallet money pays for rides and can’t be withdrawn.</p></Card>
      {w.status === 'frozen' ? <Notice tone="bad" title="Your wallet is on hold">You can’t spend from it for now. <Link to="/help">Ask our team why</Link></Notice> : null}
      <h2>History</h2>
      {w.entries.items.length ? <Card>{w.entries.items.map((e) => (
        <div key={e.id} className="carrow"><div><b>{entryLabel[e.type]}</b><p className="muted">{dateTimeLabel(e.createdAt)}{e.bucket === 'credit' ? ', free credit' : ''}{e.expiresOn ? `, use it by ${dayLabel(watInstant(e.expiresOn, '12:00'))}` : ''}</p>{e.note ? <p>{e.note}</p> : null}{e.bookingId ? <Link to={`/bookings/${e.bookingId}`}>See the booking</Link> : null}</div>
          <b className={e.amountKobo > 0 ? 'gain' : ''}>{e.amountKobo > 0 ? '+' : ''}{naira(e.amountKobo)}</b></div>))}</Card>
        : <Empty title="Nothing yet" body="Refunds, credit and payments from your wallet will be here." />}
      <Dialog open={open === 'code'} onClose={close} title="Enter a promotion code"><Code done={close} /></Dialog>
      <Dialog open={open === 'top-up'} onClose={close} title="Add money"><TopUp roomKobo={Math.max(0, w.limitKobo - w.balanceKobo)} /></Dialog>
    </div>}</Loaded></div>
  );
}

function Code({ done }: { done: () => void }) {
  const [code, setCode] = useState('');
  const redeem = useAction(() => api.redeem(code.trim().toUpperCase()), done);
  return (
    <form className="stack" noValidate onSubmit={(e) => { e.preventDefault(); if (code.trim().length >= 4) redeem.mutate(); }}>
      <Field label="Code" autoComplete="off" autoCapitalize="characters" maxLength={20} value={code} onChange={(e) => setCode(e.target.value)} hint={demo ? `Demo: try ${DEMO_PROMO}` : undefined} />
      <Problem of={redeem.error} /><Button type="submit" wide disabled={code.trim().length < 4} busy={redeem.isPending}>Use code</Button>
    </form>
  );
}

function TopUp({ roomKobo }: { roomKobo: number }) {
  const go = useNavigate();
  const [text, setText] = useState('');
  const [tried, setTried] = useState(false);
  const [reference, setReference] = useState<string | null>(null);
  const kobo = parseNaira(text);
  const wrong = !kobo || kobo < 10000 ? 'Enter a whole amount, ₦100 or more.' : kobo > roomKobo ? `You can add up to ${naira(roomKobo)} now.` : null;
  const start = useAction(async () => {
    const { topUp, checkoutUrl } = await api.startTopUp(kobo!);
    if (demo) setReference(topUp.reference); else window.location.assign(checkoutUrl);
  });
  if (reference) return <DemoCheckout reference={reference} done={() => void go(`/payment?reference=${reference}`)} />;
  return (
    <form className="stack" noValidate onSubmit={(e) => { e.preventDefault(); setTried(true); if (!wrong) start.mutate(); }}>
      <Field label="Amount (₦)" inputMode="numeric" value={text} onChange={(e) => setText(e.target.value)} error={tried ? wrong : null} hint="You pay by card or transfer on the next page." />
      <Problem of={start.error} /><Button type="submit" wide icon="lock" busy={start.isPending}>Continue to payment</Button>
    </form>
  );
}
