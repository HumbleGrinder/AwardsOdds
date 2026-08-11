import re
import unicodedata
from sqlalchemy import text
from app.db import SessionLocal


def slugify(value: str) -> str:
    value = unicodedata.normalize("NFKD", value)
    value = value.encode("ascii", "ignore").decode("ascii")
    value = value.lower().strip()
    value = value.replace("'", "")
    value = re.sub(r"^(the|a|an)\s+", "", value)
    value = re.sub(r"[^a-z0-9]+", "-", value)
    value = re.sub(r"-+", "-", value).strip("-")
    return value


CATEGORY_DATA = [
    {
        "slug": "best-actress",
        "name": "Best Actress",
        "display_order": 4,
        "nominees": [
            "Rachel Brosnahan",
            "Virginie Efira",
            "Ruth Madeley",
            "Sophie Okonedo",
            "Renate Reinsve",
            "Julianne Moore",
            "Sandra Hüller",
            "Léa Seydoux",
            "Michelle Williams",
            "Scarlett Johansson",
            "Inde Navarrette",
        ],
    },
    {
        "slug": "best-supporting-actor",
        "name": "Best Supporting Actor",
        "display_order": 5,
        "nominees": [
            "Paul Giamatti",
            "Robert Pattinson",
            "John Goodman",
            "Tom Holland",
            "Sam Rockwell",
            "Jeremy Strong",
            "Steve Buscemi",
            "Edward Norton",
            "Riz Ahmed",
            "Michael Fassbender",
            "Jesse Plemons",
            "Travis Scott",
            "Charles Melton",
            "Miles Teller",
            "Robert De Niro",
            "James Ortiz",
            "Himesh Patel",
            "Daniel Craig",
            "Colman Domingo",
            "Channing Tatum",
            "Adam Scott",
        ],
    },
    {
        "slug": "best-supporting-actress",
        "name": "Best Supporting Actress",
        "display_order": 6,
        "nominees": [
            "Margaret Qualley",
            "Betty Gilpin",
            "Tao Okamoto",
            "Isabella Rossellini",
            "Gemma Chan",
            "Anne Hathaway",
            "Penélope Cruz",
            "Mariana di Girolamo",
            "Inde Navarrette",
            "Danielle Deadwyler",
            "Zendaya",
            "Sandra Hüller",
            "Parker Posey",
        ],
    },
    {
        "slug": "best-director",
        "name": "Best Director",
        "display_order": 7,
        "nominees": [
            "Bassam Tariq",
            "Martin McDonagh",
            "Olivia Wilde",
            "Jesse Eisenberg",
            "Alejandro G. Iñárritu",
            "Denis Villeneuve",
            "Phil Lord or Christopher Miller",
            "Lance Oppenheim",
            "Steven Spielberg",
            "Peter Farrelly",
            "Christopher Nolan",
            "Aaron Sorkin",
            "David O. Russell",
            "Jordan Firstman",
        ],
    },
    {
        "slug": "best-adapted-screenplay",
        "name": "Best Adapted Screenplay",
        "display_order": 8,
        "nominees": [
            "The Odyssey",
            "The Invite",
            "The Black Ball",
            "Project Hail Mary",
            "The Adventures of Cliff Booth",
            "The Social Reckoning",
            "All of a Sudden",
            "Dune: Part Three",
            "Cry to Heaven",
            "Wildwood",
            "The Whisper Man",
            "Toy Story 5",
            "Clarissa",
            "Saturn Return",
            "Ink",
        ],
    },
    {
        "slug": "best-original-screenplay",
        "name": "Best Original Screenplay",
        "display_order": 9,
        "nominees": [
            "Wild Horse Nine",
            "Fjord",
            "Digger",
            "Obsession",
            "Club Kid",
            "Fatherland",
            "Teenage Sex and Death at Camp Miasma",
            "The Drama",
            "Josephine",
            "Forgotten Island",
            "The Black Ball",
            "The Invite",
            "A Place in Hell",
            "The Odyssey",
            "The Adventures of Cliff Booth",
            "The Debut",
            "Elsinore",
        ],
    },
    {
        "slug": "best-cinematography",
        "name": "Best Cinematography",
        "display_order": 10,
        "nominees": [
            "The Adventures of Cliff Booth",
            "Obsession",
            "Josephine",
            "The Whisper Man",
            "The Odyssey",
            "Dune: Part Three",
            "Digger",
            "Project Hail Mary",
            "Fatherland",
            "Werwulf",
        ],
    },
    {
        "slug": "best-casting",
        "name": "Best Casting",
        "display_order": 11,
        "nominees": [
            "The Odyssey",
            "The Black Ball",
            "Wild Horse Nine",
            "Digger",
            "Fjord",
            "Dune: Part Three",
            "Obsession",
            "Being Heumann",
            "Michael",
            "UNABOMBER",
            "Saturn Return",
            "Clarissa",
            "Cry to Heaven",
        ],
    },
    {
        "slug": "best-documentary-feature-film",
        "name": "Best Documentary Feature Film",
        "display_order": 12,
        "nominees": [
            "American Doctor",
            "Nuisance Bear",
            "One in a Million",
            "Musk",
            "Sometimes, I Imagine Them All at a Party",
            "Tutu",
            "Once Upon a Time in Harlem",
        ],
    },
    {
        "slug": "best-international-feature-film",
        "name": "Best International Feature Film",
        "display_order": 13,
        "nominees": [
            "Fjord",
            "The Black Ball",
            "Fatherland",
            "All of a Sudden",
            "Minotaur",
            "Sheep in the Box",
            "Coward",
            "Possible Love",
            "Rose",
            "The Dreamed Adventure",
            "Bitter Christmas",
            "The Man I Love",
            "The Beloved",
            "Hope",
            "Parallel Tales",
        ],
    },
    {
        "slug": "best-animated-feature-film",
        "name": "Best Animated Feature Film",
        "display_order": 14,
        "nominees": [
            "Toy Story 5",
            "Wildwood",
            "Hoppers",
            "Ray Gunn",
            "Forgotten Island",
            "Shaun the Sheep: The Beast of Mossy Bottom",
            "Tangles",
            "Minions & Monsters",
        ],
    },
    {
        "slug": "best-original-score",
        "name": "Best Original Score",
        "display_order": 15,
        "nominees": [
            "The Odyssey",
            "Dune: Part Three",
            "The Black Ball",
            "Disclosure Day",
            "Project Hail Mary",
            "Wild Horse Nine",
            "The Adventures of Cliff Booth",
            "The Social Reckoning",
            "The Mandalorian and Grogu",
            "The Drama",
            "Whalefall",
            "Cry to Heaven",
        ],
    },
]


def main():
    db = SessionLocal()
    try:
        event_id = db.execute(
            text("SELECT id FROM events WHERE slug = 'oscars-2027'")
        ).scalar_one()

        for cat in CATEGORY_DATA:
            db.execute(
                text("""
                    INSERT INTO categories (event_id, slug, name, display_order)
                    VALUES (:event_id, :slug, :name, :display_order)
                    ON CONFLICT (event_id, slug)
                    DO UPDATE SET
                        name = EXCLUDED.name,
                        display_order = EXCLUDED.display_order
                """),
                {
                    "event_id": event_id,
                    "slug": cat["slug"],
                    "name": cat["name"],
                    "display_order": cat["display_order"],
                },
            )

        db.commit()

        rows = db.execute(
            text("""
                SELECT id, slug
                FROM categories
                WHERE event_id = :event_id
            """),
            {"event_id": event_id},
        ).mappings().all()
        category_ids = {r["slug"]: r["id"] for r in rows}

        total_seeded = 0
        for cat in CATEGORY_DATA:
            category_id = category_ids[cat["slug"]]
            for idx, nominee_name in enumerate(cat["nominees"], start=1):
                db.execute(
                    text("""
                        INSERT INTO nominees (category_id, slug, name, display_order)
                        VALUES (:category_id, :slug, :name, :display_order)
                        ON CONFLICT (category_id, slug)
                        DO UPDATE SET
                            name = EXCLUDED.name,
                            display_order = EXCLUDED.display_order
                    """),
                    {
                        "category_id": category_id,
                        "slug": slugify(nominee_name),
                        "name": nominee_name,
                        "display_order": idx,
                    },
                )
                total_seeded += 1
            print(f"{cat['slug']}: seeded {len(cat['nominees'])}")

        db.commit()
        print(f"done: seeded {len(CATEGORY_DATA)} categories and {total_seeded} nominees")
    finally:
        db.close()


if __name__ == "__main__":
    main()
