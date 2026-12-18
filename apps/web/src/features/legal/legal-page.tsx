import { Alert } from '@/components/ui/alert';
import { LEGAL } from '@/lib/env';

/** A fact only the owner can give (company, contact, law). Never fill one in by guessing. */
export function ToFill({ children }: { children: string }) {
  return (
    <mark
      data-testid="to-fill"
      className="rounded border border-warning box-decoration-clone bg-secondary px-1 text-foreground"
    >
      [ต้องเติม: {children}]
    </mark>
  );
}

const OWNER_FACTS: Record<keyof typeof LEGAL, string> = {
  name: 'ชื่อผู้ให้บริการ',
  contact: 'ช่องทางติดต่อ',
  effectiveDate: 'วันที่เริ่มใช้',
  hosting: 'ชื่อผู้ให้บริการเซิร์ฟเวอร์และประเทศที่เก็บข้อมูล',
  minAge: 'อายุขั้นต่ำ',
  law: 'กฎหมายที่ใช้',
};

/** The owner's value from NEXT_PUBLIC_LEGAL_*, or a visible gap. */
export function OwnerFact({ of }: { of: keyof typeof LEGAL }) {
  return LEGAL[of] ? <>{LEGAL[of]}</> : <ToFill>{OWNER_FACTS[of]}</ToFill>;
}

const isDraft = Object.values(LEGAL).some((value) => !value);

export function LegalPage({
  title,
  intro,
  children,
}: {
  title: string;
  intro: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <article className="mx-auto max-w-3xl space-y-8">
      <header className="space-y-3">
        <h1 className="text-3xl leading-snug font-semibold">{title}</h1>
        <p className="text-sm text-muted-foreground">
          มีผลตั้งแต่ <OwnerFact of="effectiveDate" />
        </p>
        {isDraft && (
          <Alert variant="warning">ฉบับร่าง ยังไม่มีผลบังคับใช้ จุดที่เขียนว่า “ต้องเติม” รอข้อมูลจากผู้ให้บริการ</Alert>
        )}
        <p>{intro}</p>
      </header>
      {children}
    </article>
  );
}

export function Section({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="space-y-3 [&_li]:pl-1 [&_ul]:list-disc [&_ul]:space-y-1.5 [&_ul]:pl-5"
    >
      <h2 id={id} className="text-xl font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}
