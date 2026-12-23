import { Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { PriceHistoryPoint } from "./types";

interface Props {
  data: PriceHistoryPoint[];
}

export default function PriceHistoryChart({ data }: Props) {
  return (
    <div style={{ width: "100%", height: 220 }}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data}>
          <XAxis dataKey="date" tick={{ fontSize: 11, fill: "#64748b" }} />
          <YAxis tick={{ fontSize: 11, fill: "#64748b" }} />
          <Tooltip
            contentStyle={{
              borderRadius: "10px",
              border: "1px solid rgba(30, 41, 59, 0.12)",
              fontSize: "13px",
              color: "#1e293b",
            }}
          />
          <Line type="monotone" dataKey="price" stroke="#1e293b" strokeWidth={2.5} dot={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
