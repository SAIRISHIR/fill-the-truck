// Finds the best order by checking every group of shops on every day.

/** Which exact proposals to put to each shop: every day, and every group size. */
export function proposals(days, shopCount) {
  return days.flatMap((day) => Array.from({ length: shopCount }, (_, index) => ({ day: day.date, shops: index + 2 })));
}

/**
 * Check every group on every day.
 *
 * :param own: The amount on the visitor's own list.
 * :param answers: Each shop's answers by shop id: [{day, shops, answer, amount}].
 * :return: {plans, best}. The best plan is the earliest day, then the most shops.
 */
export function findPlans({ days, own, answers, minimum }) {
  const ids = Object.keys(answers);
  const plans = [];
  for (const day of days) {
    for (let mask = 0; mask < 2 ** ids.length; mask += 1) {
      const group = ids.filter((_, index) => mask & (1 << index));
      const shops = group.length + 1;
      let total = own;
      const refused = [];
      for (const id of group) {
        const answer = answers[id].find((entry) => entry.day === day.date && entry.shops === shops);
        if (answer?.answer === "yes") {
          total += answer.amount;
        } else {
          refused.push(id);
        }
      }
      const members = refused.length ? [] : group.map((id) => ({
        id, amount: answers[id].find((entry) => entry.day === day.date && entry.shops === shops).amount,
      }));
      const works = own > 0 && refused.length === 0 && total >= minimum;
      plans.push({ day: day.date, group, members, refused, total: refused.length ? null : total, short: refused.length ? null : Math.max(0, minimum - total), works });
    }
  }
  const working = plans.filter((plan) => plan.works && plan.group.length > 0);
  working.sort((a, b) => a.day.localeCompare(b.day) || b.group.length - a.group.length || a.total - b.total);
  return { plans, best: working[0] ?? null };
}
