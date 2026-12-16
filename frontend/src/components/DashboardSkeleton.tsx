export default function DashboardSkeleton() {
  return (
    <div className="space-y-5 pb-16 animate-fade-in w-full">
      {/* Header Tabs Skeleton */}
      <div className="flex items-center justify-between pb-3 border-b border-[var(--color-border)]">
        <div className="flex items-center gap-2">
          <div className="w-24 h-9 rounded-full bg-[var(--color-surface)] animate-pulse" />
          <div className="w-24 h-9 rounded-full bg-[var(--color-surface-card)] border border-[var(--color-border)] animate-pulse" />
          <div className="w-28 h-9 rounded-full bg-[var(--color-surface-card)] border border-[var(--color-border)] animate-pulse" />
        </div>
        <div className="flex items-center gap-2">
          <div className="w-28 h-9 rounded-full bg-[var(--color-surface-card)] border border-[var(--color-border)] animate-pulse hidden sm:block" />
          <div className="w-24 h-9 rounded-full bg-[var(--color-surface-card)] border border-[var(--color-border)] animate-pulse" />
        </div>
      </div>

      {/* 4 Bento KPI Cards Skeleton */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="p-5 rounded-[22px] bg-[var(--color-surface-card)] border border-[var(--color-border)] flex flex-col justify-between h-36"
          >
            <div className="flex items-center justify-between">
              <div className="w-24 h-3.5 rounded-full bg-[var(--color-surface)] animate-pulse" />
              <div className="w-12 h-5 rounded-full bg-[var(--color-surface)] animate-pulse" />
            </div>
            <div>
              <div className="w-32 h-8 rounded-lg bg-[var(--color-surface)] animate-pulse mb-2" />
              <div className="w-28 h-3 rounded-full bg-[var(--color-surface)] animate-pulse" />
            </div>
          </div>
        ))}
      </div>

      {/* Visual Analytics Grid Skeleton */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 p-6 rounded-[24px] bg-[var(--color-surface-card)] border border-[var(--color-border)] space-y-4">
          <div className="flex items-center justify-between">
            <div className="space-y-1.5">
              <div className="w-40 h-4 rounded-full bg-[var(--color-surface)] animate-pulse" />
              <div className="w-28 h-3 rounded-full bg-[var(--color-surface)] animate-pulse" />
            </div>
            <div className="w-24 h-8 rounded-full bg-[var(--color-surface)] animate-pulse" />
          </div>

          <div className="h-60 rounded-2xl bg-[var(--color-surface)]/70 flex items-end justify-between p-4 gap-2">
            {[40, 65, 30, 85, 55, 95, 45, 75, 60, 80, 50, 70].map((h, idx) => (
              <div
                key={idx}
                className="flex-1 rounded-xl bg-[var(--color-surface-hover)] animate-pulse"
                style={{ height: `${h}%` }}
              />
            ))}
          </div>
        </div>

        <div className="p-6 rounded-[24px] bg-[var(--color-surface-card)] border border-[var(--color-border)] space-y-4 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <div className="w-36 h-4 rounded-full bg-[var(--color-surface)] animate-pulse" />
            <div className="w-20 h-7 rounded-full bg-[var(--color-surface)] animate-pulse" />
          </div>

          <div className="flex items-center justify-center my-4">
            <div className="w-36 h-36 rounded-full border-8 border-[var(--color-surface)] border-t-[var(--color-border-strong)] animate-pulse flex items-center justify-center">
              <div className="w-16 h-4 rounded-full bg-[var(--color-surface)] animate-pulse" />
            </div>
          </div>

          <div className="space-y-2.5">
            {[1, 2, 3].map((j) => (
              <div key={j} className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="w-2.5 h-2.5 rounded-full bg-[var(--color-surface)]" />
                  <div className="w-20 h-3 rounded-full bg-[var(--color-surface)] animate-pulse" />
                </div>
                <div className="w-12 h-3 rounded-full bg-[var(--color-surface)] animate-pulse" />
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Bottom Row Skeleton */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 p-6 rounded-[24px] bg-[var(--color-surface-card)] border border-[var(--color-border)] space-y-3">
          <div className="w-32 h-4 rounded-full bg-[var(--color-surface)] animate-pulse mb-3" />
          {[1, 2, 3].map((k) => (
            <div
              key={k}
              className="p-3.5 rounded-2xl bg-[var(--color-surface)] flex items-center justify-between"
            >
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-[var(--color-surface-hover)] animate-pulse" />
                <div className="space-y-1.5">
                  <div className="w-28 h-3.5 rounded-full bg-[var(--color-surface-hover)] animate-pulse" />
                  <div className="w-20 h-2.5 rounded-full bg-[var(--color-surface-hover)] animate-pulse" />
                </div>
              </div>
              <div className="w-16 h-4 rounded-full bg-[var(--color-surface-hover)] animate-pulse" />
            </div>
          ))}
        </div>

        <div className="p-6 rounded-[24px] bg-[var(--color-surface-card)] border border-[var(--color-border)] space-y-4">
          <div className="w-28 h-4 rounded-full bg-[var(--color-surface)] animate-pulse" />
          <div className="h-11 rounded-full bg-[var(--color-surface)] animate-pulse" />
          <div className="grid grid-cols-4 gap-2 pt-2">
            {[1, 2, 3, 4].map((m) => (
              <div key={m} className="flex flex-col items-center gap-1.5">
                <div className="w-10 h-10 rounded-full bg-[var(--color-surface)] animate-pulse" />
                <div className="w-10 h-2 rounded-full bg-[var(--color-surface)] animate-pulse" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
