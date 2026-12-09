import { CymaticsLab } from "@/components/cymatics-lab";

export default function Page() {
  return (
    <>
      <header className="topbar">
        <svg className="brand" width="30" height="30" viewBox="0 0 44 44" aria-hidden="true">
          <rect width="44" height="44" rx="12" fill="currentColor" />
          <path d="M8 22h5l4-9 5 18 5-18 4 9h5" fill="none" stroke="#152016" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <h1>Cymatics Lab</h1>
      </header>
      <CymaticsLab />
    </>
  );
}
