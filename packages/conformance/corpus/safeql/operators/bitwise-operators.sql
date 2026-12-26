--# when bitwise operators take integers
--# then bitwise AND (&) gives a number
SELECT 5 & 3
--> { '?column?': number }

--# then bitwise OR (|) gives a number
SELECT 5 | 3
--> { '?column?': number }

--# then bitwise XOR (#) gives a number
SELECT 5 # 3
--> { '?column?': number }

--# then a left shift (<<) gives a number
SELECT 1 << 2
--> { '?column?': number }

--# then a right shift (>>) gives a number
SELECT 4 >> 1
--> { '?column?': number }

--# then bitwise NOT (~) gives a number
SELECT ~5
--> { '?column?': number }

--# when XOR (#) takes two varying bit strings
--# then the result is a non-null string
SELECT B'101'::varbit # B'011'::varbit AS bits
--> { bits: string }
