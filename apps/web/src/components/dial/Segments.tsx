/**
 * Seven-segment digits, drawn as SVG: the orange date a point-and-shoot camera burns into
 * the corner of a print ('26 11 22). Characters: 0-9, space, ' and -.
 */
const SEG: Record<string, string> = {
  "0": "abcdef", "1": "bc", "2": "abdeg", "3": "abcdg", "4": "bcfg",
  "5": "acdfg", "6": "acdefg", "7": "abc", "8": "abcdefg", "9": "abcdfg", "-": "g", " ": "",
};

// One cell is 12 × 20 units; bars are 2.2 thick with chamfered ends.
const BAR: Record<string, string> = {
  a: "2.4,1 9.6,1 8.4,2.4 3.6,2.4",
  b: "10,1.6 10,9.2 8.8,8.2 8.8,2.8",
  c: "10,10.8 10,18.4 8.8,17.2 8.8,11.8",
  d: "2.4,19 9.6,19 8.4,17.6 3.6,17.6",
  e: "2,10.8 2,18.4 3.2,17.2 3.2,11.8",
  f: "2,1.6 2,9.2 3.2,8.2 3.2,2.8",
  g: "2.6,10 3.6,9.1 8.4,9.1 9.4,10 8.4,10.9 3.6,10.9",
};

export function Segments({ text, className, title }: { text: string; className?: string; title?: string }) {
  const chars = [...text];
  let x = 0;
  const cells: React.ReactNode[] = [];
  chars.forEach((ch, i) => {
    if (ch === "'") {
      cells.push(<polygon key={i} points={`${x + 1.2},1 ${x + 3},1 ${x + 2},6 ${x + 1},6`} />);
      x += 4.5;
      return;
    }
    const on = SEG[ch] ?? "";
    cells.push(
      <g key={i} transform={`translate(${x} 0) skewX(-6)`}>
        {Object.entries(BAR).map(([s, pts]) => (
          <polygon key={s} points={pts} opacity={on.includes(s) ? 1 : 0.06} />
        ))}
      </g>,
    );
    x += ch === " " ? 6 : 12.5;
  });
  return (
    <svg
      viewBox={`-1 0 ${x + 2} 20`}
      className={className}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      fill="currentColor"
      style={{ height: "1em", width: "auto", overflow: "visible" }}
    >
      {cells}
    </svg>
  );
}

/** '26 11 22 — the camera-back date format. */
export function imprintText(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `'${y.slice(2)} ${String(Number(m)).padStart(2, " ")} ${d}`;
}
