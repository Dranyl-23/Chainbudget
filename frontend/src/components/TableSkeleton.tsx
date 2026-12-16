export default function TableSkeleton() {
  return (
    <div className="w-full animate-fade-in">
      <div className="ot-table-container w-full">
        <div className="bg-[var(--color-surface)] border-b border-[var(--color-border)] px-5 py-3.5 flex items-center gap-4">
          <div className="w-32 h-3.5 rounded-full bg-[var(--color-surface-hover)] animate-pulse" />
          <div className="w-24 h-3.5 rounded-full bg-[var(--color-surface-hover)] animate-pulse hidden md:block" />
          <div className="w-28 h-3.5 rounded-full bg-[var(--color-surface-hover)] animate-pulse hidden lg:block" />
          <div className="w-20 h-3.5 rounded-full bg-[var(--color-surface-hover)] animate-pulse ml-auto" />
        </div>

        <div className="divide-y divide-[var(--color-border)]">
          {[1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="px-5 py-4 flex items-center gap-4">
              <div className="flex items-center gap-3 w-1/3 min-w-44">
                <div className="w-9 h-9 rounded-xl bg-[var(--color-surface)] animate-pulse shrink-0" />
                <div className="space-y-1.5 flex-1 min-w-0">
                  <div
                    className="h-3.5 rounded-full bg-[var(--color-surface)] animate-pulse"
                    style={{ width: `${65 + ((i * 7) % 25)}%` }}
                  />
                  <div
                    className="h-2.5 rounded-full bg-[var(--color-surface)] animate-pulse"
                    style={{ width: `${40 + ((i * 9) % 20)}%` }}
                  />
                </div>
              </div>

              <div className="w-1/4 hidden md:flex items-center">
                <div className="h-6 rounded-full w-20 bg-[var(--color-surface)] animate-pulse" />
              </div>

              <div className="w-1/4 hidden lg:flex items-center">
                <div
                  className="h-3.5 rounded-full bg-[var(--color-surface)] animate-pulse"
                  style={{ width: `${50 + ((i * 11) % 30)}%` }}
                />
              </div>

              <div className="w-1/4 flex justify-end items-center ml-auto">
                <div className="h-4 rounded-full bg-[var(--color-surface)] w-20 animate-pulse" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
