--# when a 2D and a 1D array literal are sliced
--# then each slice keeps the depth of its array
SELECT (ARRAY[[1,2],[3,4]])[1:1] AS grid, (ARRAY[1,2,3])[2:3] AS list
--> { grid: number[][] | null; list: number[] | null }
--~ grid is never null: a slice of a not-null array is an array, empty past its end
--~ list is never null: a slice of a not-null array is an array, empty past its end

--# when a 2D array literal is indexed and then sliced
--# then the index acts as a slice and both dimensions stay
SELECT (ARRAY[[1,2],[3,4]])[1][1:2] AS grid
--> { grid: number[][] | null }
--~ grid is never null: a slice of a not-null array is an array, empty past its end

--# when ARRAY[] wraps an element picked out of a 2D array
--# then it is a 1D array of nullable numbers
SELECT ARRAY[(ARRAY[[1,2],[3,4]])[1][2]] AS list
--> { list: (number | null)[] }

--# when ARRAY[] wraps a slice of a row's array field
--# then the depth of the field is unknown, so the elements are unknown
SELECT ARRAY[(ROW(ARRAY[[1,2],[3,4]])).f1[1:1]] AS grid
--> { grid: (unknown | null)[] }
