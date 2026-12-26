export const examples = [
  {
    name: "Customer orders",
    sql: `SELECT o.id, c.name, o.total_amount, o.created_at
FROM orders o
JOIN customers c ON o.customer_id = c.id
WHERE o.status = 'completed' AND c.region = 'West'
ORDER BY o.created_at DESC
LIMIT 50;`,
  },
  {
    name: "Revenue by region",
    sql: `SELECT c.region, SUM(o.total_amount) AS revenue
FROM customers c
JOIN orders o ON c.id = o.customer_id
WHERE o.status = 'completed'
GROUP BY c.region
ORDER BY revenue DESC;`,
  },
  {
    name: "Recent transactions",
    sql: `SELECT id, total_amount, created_at
FROM orders
WHERE customer_id = 217
ORDER BY created_at DESC;`,
  },
];
