/* The offline preview uses the same scoring weights as the server. */
function gradePreview(exam, answers) {
  let rawPoints = 0;
  let rawMax = 0;
  const hasEssay = exam.questions.some(q => q.type === 'essay' && !q.excluded);
  const numeric = value => {
    const text = String(value ?? '').trim().replace(',', '.').replace('−','-');
    return /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(text) ? Number(text) : NaN;
  };
  const details = exam.questions.map((q, i) => {
    if (q.excluded || q.type === 'essay') return null;
    const value = answers[i];
    if (q.type === 'tf') {
      const correct = q.key.filter((key, j) => key === value?.[j]).length;
      rawPoints += [0, .1, .25, .5, 1][correct];
      rawMax++;
      return {key:q.key, correct, outOf:4};
    }
    const short = q.type === 'short';
    const correct = Number(short ? numeric(q.key) === numeric(value) : q.key === value);
    const weight = short ? .5 : .25;
    rawMax += weight;
    rawPoints += correct * weight;
    return {key:q.key, correct, outOf:1};
  });
  const auto_max = rawMax ? (hasEssay ? 7 : 10) : 0;
  return {details, auto_max, essay_max:10-auto_max,
    auto:rawMax ? Math.round(rawPoints*auto_max/rawMax*100)/100 : 0,
    essay:hasEssay ? null : 0};
}
