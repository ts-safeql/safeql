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
