import { Logo } from "./logo";

/** Shown instead of the app when a build is missing required public config. */
export function SetupNotice({ missing }: { missing: string[] }) {
  return (
    <main className="mx-auto flex max-w-xl flex-1 flex-col justify-center gap-4 px-4 py-16">
      <div className="flex items-center gap-2 text-lg font-semibold">
        <Logo /> LendLoop
      </div>
      <h1 className="text-2xl font-semibold tracking-tight">Configuration needed</h1>
      <p className="text-stone-700">
        This build is missing the following environment variables. Add them to{" "}
        <code className="rounded bg-stone-100 px-1">.env.local</code> (see{" "}
        <code className="rounded bg-stone-100 px-1">.env.example</code>) and rebuild.
      </p>
      <ul className="list-inside list-disc font-mono text-sm text-stone-800">
        {missing.map((name) => (
          <li key={name}>{name}</li>
        ))}
      </ul>
    </main>
  );
}
