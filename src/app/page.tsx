import { HeroCta } from "@/components/hero-cta";
import { PublicToolList } from "@/components/public-tool-list";

const steps = [
  { title: "List", text: "Share a drill, a tent or a ladder you rarely use." },
  { title: "Request", text: "Pick dates. The owner approves or declines." },
  { title: "Return", text: "Get a friendly reminder if something is overdue." },
];

export default function HomePage() {
  return (
    <div className="space-y-14">
      <section className="pt-6 text-center sm:pt-12">
        <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">LendLoop</h1>
        <p className="mt-3 text-xl text-stone-700 sm:text-2xl">
          Borrow what you need. Lend what you don&apos;t.
        </p>
        <p className="mx-auto mt-4 max-w-xl text-stone-600">
          A neighborhood board for sharing tools. Fewer things bought for one job,
          more things actually used.
        </p>
        <div className="mt-8">
          <HeroCta />
        </div>
      </section>

      <section aria-labelledby="available-heading">
        <div className="mb-4 flex items-baseline justify-between">
          <h2 id="available-heading" className="text-lg font-semibold">
            Available now
          </h2>
          <p className="text-sm text-stone-500">Sign in to see details and request a tool.</p>
        </div>
        <PublicToolList />
      </section>

      <section className="grid gap-4 sm:grid-cols-3">
        {steps.map((step, i) => (
          <div key={step.title} className="rounded-xl border border-stone-200 bg-white p-5">
            <p className="text-sm font-medium text-emerald-700">Step {i + 1}</p>
            <p className="mt-1 font-semibold">{step.title}</p>
            <p className="mt-1 text-sm text-stone-600">{step.text}</p>
          </div>
        ))}
      </section>
    </div>
  );
}
