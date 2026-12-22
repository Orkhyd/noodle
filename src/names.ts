export type Named = { id: number; name: string; fullName: string };

const MAX_LETTERS = 3;

const fold = (name: string) => name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

const familyOf = ({ name, fullName }: Named) => (fullName.startsWith(`${name} `) ? fullName.slice(name.length).trim().normalize("NFC") : "");

const startOf = (person: Named, letters: number) => [...familyOf(person)].slice(0, letters).join("").trim();

function labelOf(person: Named, namesakes: Named[]): string {
  if (!namesakes.length || !familyOf(person)) return person.name;
  const enough = (letters: number) => !namesakes.some((other) => fold(startOf(other, letters)) === fold(startOf(person, letters)));
  let letters = 1;
  while (letters < MAX_LETTERS && !enough(letters)) letters++;
  const start = startOf(person, letters);
  return `${person.name} ${start.charAt(0).toUpperCase()}${start.slice(1).toLowerCase()}.`;
}

export function displayNames(people: Named[]): Map<number, string> {
  const byFirstName = Map.groupBy(people, ({ name }) => fold(name));
  const taken = new Set<string>();
  const names = new Map<number, string>();
  for (const person of people) {
    const label = labelOf(person, (byFirstName.get(fold(person.name)) ?? []).filter(({ id }) => id !== person.id));
    let name = label;
    for (let number = 2; taken.has(fold(name)); number++) name = `${label} ${number}`;
    taken.add(fold(name));
    names.set(person.id, name);
  }
  return names;
}
