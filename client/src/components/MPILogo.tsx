export function MPILogo() {
  return (
    <div className="fixed top-4 sm:top-8 right-4 sm:right-8 z-50 flex items-start gap-0.5">
      {/* MPI Text */}
      <div className="relative">
        <svg
          width="80"
          height="32"
          viewBox="0 0 80 32"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className="drop-shadow-lg"
        >
          {/* Geometric background elements */}
          <defs>
            <linearGradient id="mpi-gradient" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="currentColor" stopOpacity="0.15" />
              <stop offset="100%" stopColor="currentColor" stopOpacity="0.05" />
            </linearGradient>
          </defs>

          {/* Background geometric shape */}
          <path
            d="M 2 8 L 10 2 L 70 2 L 78 8 L 78 24 L 70 30 L 10 30 L 2 24 Z"
            fill="url(#mpi-gradient)"
            className="text-zinc-400 dark:text-zinc-400 light:text-zinc-600"
          />

          {/* MPI Text */}
          <text
            x="40"
            y="22"
            textAnchor="middle"
            className="fill-current text-zinc-200 dark:text-zinc-200 light:text-zinc-950"
            style={{
              fontSize: '18px',
              fontFamily: 'Space Grotesk, sans-serif',
              fontWeight: 600,
              letterSpacing: '0.1em'
            }}
          >
            MPI
          </text>
        </svg>
      </div>

      {/* TM Symbol */}
      <span className="text-[8px] text-zinc-500 dark:text-zinc-500 light:text-zinc-600 font-semibold mt-0.5">
        ™
      </span>
    </div>
  );
}
