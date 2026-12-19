import dedent from "dedent";
import { describe, expect, it } from "vitest";
import { AnnotationDiffer } from "../src/index";

describe("AnnotationDiffer", () => {
  it("should show only the columns that differ", () => {
    // ACT
    const diff = new AnnotationDiffer().render({
      annotation: "{ id: number; avatarPath: string; videoId: number; createdAt: Date }[]",
      query: `{ id: number; avatarPath: string | null; videoId: number | null; thumbnailUrl: string | null; createdAt: Date }[]`,
    });

    // ASSERT
    expect(diff).toBe(dedent`
      Type annotation doesn't match the query (- annotation, + query):

        {
          ...2 matching columns
      -   avatarPath: string;
      +   avatarPath: string | null;
      -   videoId: number;
      +   videoId: number | null;
      +   thumbnailUrl: string | null;
        }[]
    `);
  });

  it("should keep the annotation's column order", () => {
    // ACT
    const diff = new AnnotationDiffer().render({
      annotation: "{ name: string; id: number }",
      query: "{ id: number; name: string | null }",
    });

    // ASSERT
    expect(diff).toBe(dedent`
      Type annotation doesn't match the query (- annotation, + query):

        {
          ...1 matching column
      -   name: string;
      +   name: string | null;
        }
    `);
  });

  it("should show a removed column before the one the query returns in its place", () => {
    // ACT
    const diff = new AnnotationDiffer().render({
      annotation: "{ name: string }",
      query: "{ id: number }",
    });

    // ASSERT
    expect(diff).toBe(dedent`
      Type annotation doesn't match the query (- annotation, + query):

        {
      -   name: string;
      +   id: number;
        }
    `);
  });

  it("should show the differences inside a nested object", () => {
    // ACT
    const diff = new AnnotationDiffer().render({
      annotation: "{ id: number; author: { id: number; name: string; email: string } }",
      query: "{ id: number; author: { id: number; name: string; email: string | null } }",
    });

    // ASSERT
    expect(diff).toBe(dedent`
      Type annotation doesn't match the query (- annotation, + query):

        {
          ...1 matching column
          author: {
            ...2 matching fields
      -     email: string;
      +     email: string | null;
          };
        }
    `);
  });

  it("should show a change around a nested object on its closing line", () => {
    // ACT
    const diff = new AnnotationDiffer().render({
      annotation: "{ posts: { title: string; tags: string[] }[] }",
      query: "{ posts: { title: string; tags: string[] | null }[] | null }",
    });

    // ASSERT
    expect(diff).toBe(dedent`
      Type annotation doesn't match the query (- annotation, + query):

        {
          posts: {
            ...1 matching field
      -     tags: string[];
      +     tags: string[] | null;
      -   }[];
      +   }[] | null;
        }
    `);
  });

  it("should shorten a nested object whose fields all match", () => {
    // ACT
    const diff = new AnnotationDiffer().render({
      annotation: "{ id: number; author: { name: string } }",
      query: "{ id: number; author: { name: string } | null }",
    });

    // ASSERT
    expect(diff).toBe(dedent`
      Type annotation doesn't match the query (- annotation, + query):

        {
          ...1 matching column
      -   author: { ... };
      +   author: { ... } | null;
        }
    `);
  });

  it("should count a column the comparer accepts as matching", () => {
    // ACT
    const diff = new AnnotationDiffer().render({
      annotation: "{ id: number; data: any; flag: boolean; kind: 'a' | 'b' }",
      query: "{ id: string; data: { a: number }; flag: true | false; kind: 'b' | 'a' }",
    });

    // ASSERT
    expect(diff).toBe(dedent`
      Type annotation doesn't match the query (- annotation, + query):

        {
          ...3 matching columns
      -   id: number;
      +   id: string;
        }
    `);
  });

  it("should say when the query returns no columns", () => {
    // ACT
    const diff = new AnnotationDiffer().render({ annotation: "{ id: number }", query: null });

    // ASSERT
    expect(diff).toBe("The query returns no columns, so it needs no type annotation.");
  });

  it("should show a missing row array on its own", () => {
    // ACT
    const diff = new AnnotationDiffer().render({
      annotation: "{ id: number; name: string }",
      query: "{ id: number; name: string }[]",
    });

    // ASSERT
    expect(diff).toBe(dedent`
      Type annotation doesn't match the query (- annotation, + query):

      - { ... }
      + { ... }[]
    `);
  });

  it("should show an optional mark as a change", () => {
    // ACT
    const diff = new AnnotationDiffer().render({
      annotation: "{ id: number; middle_name: string | null }",
      query: "{ id: number; middle_name?: string | null }",
    });

    // ASSERT
    expect(diff).toBe(dedent`
      Type annotation doesn't match the query (- annotation, + query):

        {
          ...1 matching column
      -   middle_name: string | null;
      +   middle_name?: string | null;
        }
    `);
  });

  it("should print literals in single quotes", () => {
    // ACT
    const diff = new AnnotationDiffer().render({
      annotation: "{ role: 'admin' | 'viewer' }",
      query: "{ role: 'admin' | 'viewer' | 'guest' }",
    });

    // ASSERT
    expect(diff).toBe(dedent`
      Type annotation doesn't match the query (- annotation, + query):

        {
      -   role: 'admin' | 'viewer';
      +   role: 'admin' | 'viewer' | 'guest';
        }
    `);
  });

  it("should keep the parentheses around a union in an array", () => {
    // ACT
    const diff = new AnnotationDiffer().render({
      annotation: "{ tags: string[] }",
      query: "{ tags: (string | null)[] }",
    });

    // ASSERT
    expect(diff).toBe(dedent`
      Type annotation doesn't match the query (- annotation, + query):

        {
      -   tags: string[];
      +   tags: (string | null)[];
        }
    `);
  });

  it("should show the differences inside an object that follows null in a union", () => {
    // ACT
    const diff = new AnnotationDiffer().render({
      annotation: "{ author: null | { id: number } }",
      query: "{ author: { id: string } | null }",
    });

    // ASSERT
    expect(diff).toBe(dedent`
      Type annotation doesn't match the query (- annotation, + query):

        {
          author: {
      -     id: number;
      +     id: string;
          } | null;
        }
    `);
  });

  it("should treat the same union around a nested object as matching in any order", () => {
    // ACT
    const diff = new AnnotationDiffer().render({
      annotation: "{ author: { id: number } | null | undefined }",
      query: "{ author: { id: string } | undefined | null }",
    });

    // ASSERT
    expect(diff).toBe(dedent`
      Type annotation doesn't match the query (- annotation, + query):

        {
          author: {
      -     id: number;
      +     id: string;
          } | null | undefined;
        }
    `);
  });
});
