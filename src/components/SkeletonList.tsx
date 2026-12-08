export function SkeletonList() {
  return (
    <div aria-busy="true" aria-label="Loading showtimes and Rotten Tomatoes scores">
      {[0, 1, 2, 3, 4].map((i) => (
        <div key={i} className="skeleton-row">
          <div className="skel" style={{ width: 76, height: 112 }} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16 }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, flex: 1 }}>
                <div className="skel" style={{ width: '42%', height: 22 }} />
                <div className="skel" style={{ width: '28%', height: 14 }} />
              </div>
              <div className="skel" style={{ width: 132, height: 42 }} />
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
              <div className="skel" style={{ width: 72, height: 30 }} />
              <div className="skel" style={{ width: 72, height: 30 }} />
              <div className="skel" style={{ width: 72, height: 30 }} />
              <div className="skel" style={{ width: 72, height: 30 }} />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
