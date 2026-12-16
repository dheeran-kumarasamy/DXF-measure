import React from "react";
import "./TableWrapper.css";

interface TableWrapperProps {
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
  freezeHeader?: boolean;
  freezeFirstColumn?: boolean;
  freezeLeadingColumns?: number;
  stickyHeaderTop?: number;
}

export default function TableWrapper({
  children,
  className,
  style,
  freezeHeader = true,
  freezeFirstColumn = true,
  freezeLeadingColumns = 1,
  stickyHeaderTop = 0,
}: TableWrapperProps) {
  const wrapperRef = React.useRef<HTMLDivElement>(null);
  const [freezeOffsets, setFreezeOffsets] = React.useState({ col2Left: 0, col3Left: 0 });

  React.useEffect(() => {
    if (!freezeFirstColumn || freezeLeadingColumns <= 1) {
      return;
    }

    const updateOffsets = () => {
      const wrapper = wrapperRef.current;
      if (!wrapper) {
        return;
      }

      const firstRow = wrapper.querySelector("table thead tr") || wrapper.querySelector("table tbody tr");
      if (!firstRow) {
        setFreezeOffsets({ col2Left: 0, col3Left: 0 });
        return;
      }

      const cells = firstRow.querySelectorAll<HTMLElement>("th, td");
      const col1 = cells[0]?.getBoundingClientRect().width || 0;
      const col2 = cells[1]?.getBoundingClientRect().width || 0;

      setFreezeOffsets({ col2Left: col1, col3Left: col1 + col2 });
    };

    updateOffsets();
    window.addEventListener("resize", updateOffsets);

    return () => {
      window.removeEventListener("resize", updateOffsets);
    };
  }, [children, freezeFirstColumn, freezeLeadingColumns]);

  const wrapperClassName = [
    "table-wrapper",
    freezeHeader ? "table-freeze-header" : "",
    freezeFirstColumn ? "table-freeze-first-col" : "",
    freezeFirstColumn && freezeLeadingColumns >= 2 ? "table-freeze-col-2" : "",
    freezeFirstColumn && freezeLeadingColumns >= 3 ? "table-freeze-col-3" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      ref={wrapperRef}
      style={{
        width: "100%",
        overflowX: "auto",
        WebkitOverflowScrolling: "touch",
        borderRadius: "10px",
        border: "1px solid var(--border, #e5e7eb)",
        marginBottom: "16px",
        ["--freeze-col-2-left" as any]: `${freezeOffsets.col2Left}px`,
        ["--freeze-col-3-left" as any]: `${freezeOffsets.col3Left}px`,
        ["--freeze-header-top" as any]: `${Math.max(0, stickyHeaderTop)}px`,
        ...style,
      }}
      className={wrapperClassName}
    >
      {children}
    </div>
  );
}
