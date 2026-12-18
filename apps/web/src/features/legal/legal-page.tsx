import { Alert } from '@/components/ui/alert';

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
          มีผลตั้งแต่ <ToFill>วันที่เริ่มใช้</ToFill>
        </p>
        <Alert variant="warning">ฉบับร่าง ยังไม่มีผลบังคับใช้ จุดที่เขียนว่า “ต้องเติม” รอข้อมูลจากผู้ให้บริการ</Alert>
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
